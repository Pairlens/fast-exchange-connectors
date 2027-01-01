# Copyright (c) 2026 Juan Ignacio Molina Estrada
# SPDX-License-Identifier: MIT
"""Measure two installed browser bundles with offline Binance Spot replies."""

import argparse
import csv
import hashlib
import hmac
import json
import math
import os
import platform
import sys
import time
from importlib.metadata import version
from pathlib import Path
from statistics import median
from urllib.parse import parse_qsl, urlsplit

HERE = Path(__file__).resolve().parent
JOBS = ("market", "limit", "cancel")
COUNT = 200
ORIGIN = "https://fixture.invalid/"
HTML = """<meta http-equiv="Content-Security-Policy"
content="default-src 'none'; script-src 'self'; connect-src 'none'">
<link rel="icon" href="data:,">"""


def check(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def bundle(directory, project):
    name = f"browser/{project}-binance.js"
    data = (directory / name).read_bytes()
    checksums = (directory / "SHA256SUMS").read_text().splitlines()
    check(f"{digest(data)}  {name}" in checksums, f"Unexpected bytes in {name}")
    return data


def verify(job, order_id, wire, stamp):
    url, method, key, body = wire
    address = urlsplit(url)
    check(address._replace(query="").geturl() == "https://api.binance.com/api/v3/order",
          "Unexpected Binance endpoint")
    cancel = job == "cancel"
    check(method == ("DELETE" if cancel else "POST") and key == "offline",
          "Unexpected method or key")
    check(bool(body) != bool(address.query), "Missing or split payload")
    message, tag = (body or address.query).split("&signature=")
    signature = hmac.digest(b"offline-example", message.encode(), "sha256").hex()
    check(hmac.compare_digest(signature, tag), "Invalid Binance signature")
    items = parse_qsl(message, keep_blank_values=True, strict_parsing=True)
    fields = dict(items)
    check(len(fields) == len(items), "Repeated order field")
    timestamp = int(fields.pop("timestamp"))
    check(stamp[0] - 4000 < timestamp < stamp[1] + 500, "Invalid timestamp")
    expected = dict(symbol="BTCUSDT", recvWindow="5000")
    if cancel:
        expected.update(orderId=str(order_id))
    else:
        expected.update(newClientOrderId=f"web-order-{order_id}", quantity="0.012",
                        newOrderRespType="RESULT", type=job.upper(),
                        side="BUY" if job == "market" else "SELL")
        if job == "limit":
            expected.update(price="49000", timeInForce="GTC")
    check(fields == expected, "Unexpected order fields")


def schedule(pairs, rival):
    for pair in range(pairs):
        clients = ("candidate", rival)
        for name in reversed(clients) if pair % 2 else clients:
            yield pair, name


def blocks(pair, rounds):
    for i in range(rounds * len(JOBS)):
        yield i, JOBS[(i + pair) % len(JOBS)]


def trial(context, inputs, pair, client, rounds):
    blocked = []

    def intercept(route):
        if route.request.url == ORIGIN:
            route.fulfill(content_type="text/html", body=HTML)
        elif route.request.url == ORIGIN + "client.js":
            route.fulfill(content_type="text/javascript", body=inputs[client])
        else:
            blocked.append(route.request.url)
            route.abort()

    context.route("**/*", intercept)
    page = context.new_page()
    page.goto(ORIGIN)
    markets = json.loads(inputs["fixture"])["markets"]
    page.evaluate("(" + inputs["page"].decode() + ")",
                  dict(markets=markets, count=COUNT, branch=client != "binance-api-node"))
    cdp = context.new_cdp_session(page)
    cdp.send("Performance.enable", {"timeDomain": "threadTicks"})

    def cpu():
        return next(m["value"] for m in cdp.send("Performance.getMetrics")["metrics"]
                    if m["name"] == "ThreadTime")

    def heap(collect=False):
        if collect:
            for _ in range(2):
                cdp.send("HeapProfiler.collectGarbage")
        return cdp.send("Runtime.getHeapUsage")

    before = heap(True)
    page.evaluate("load()")
    imported = heap()["usedSize"]
    samples = []
    previous = 0
    for i, job in blocks(pair, rounds):
        base = 100000000 + i * COUNT
        page.evaluate("p => prepare(p)", [job, base])
        # Leave space for a signed millisecond timestamp per request.
        time.sleep(max(0, previous + 0.22 - time.monotonic()))
        previous = time.monotonic()
        start = cpu()
        stamp = page.evaluate("sample()")
        duration = cpu() - start
        used = heap()["usedSize"]
        wires = page.evaluate("exportWires()")
        check(len(wires) == COUNT, "Wrong number of orders")
        for offset, wire in enumerate(wires):
            verify(job, base + offset, wire, stamp)
        samples.append(dict(job=job, stamp=stamp, threadSeconds=duration, used=used))
    after = heap(True)
    page.evaluate("shutdown()")
    check(not blocked, "Unexpected network request")
    return dict(client=client, pair=pair + 1, before=before, after=after,
                imported=imported, samples=samples)


def collect(output, inputs, settings):
    from playwright.sync_api import sync_playwright

    with sync_playwright() as driver, output.open("x") as log:
        browser = driver.chromium.launch(
            executable_path=os.environ.get("CHROMIUM"),
            args=["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
        )
        info = dict(settings, chromium=browser.version, playwright=version("playwright"),
                    system=platform.platform(), python=platform.python_version())
        print(json.dumps(info), file=log, flush=True)
        for pair, client in schedule(settings["pairs"], settings["rival"]):
            context = browser.new_context(service_workers="block")
            try:
                row = trial(context, inputs, pair, client, settings["rounds"])
                print(json.dumps(row), file=log, flush=True)
                print(f"Finished pair {pair + 1}, {client}.", file=sys.stderr)
            finally:
                context.close()
        browser.close()


def metrics(row, pair, rounds):
    before, after = row["before"], row["after"]
    result = {"retained_js_bytes": after["usedSize"] - before["usedSize"]}
    result["retained_total_bytes"] = (result["retained_js_bytes"]
                                      + after["backingStorageSize"]
                                      - before["backingStorageSize"])
    samples = row["samples"]
    check(len(samples) == rounds * len(JOBS), "Incomplete page")
    peaks = [row["imported"], after["usedSize"]]
    for i, job in blocks(pair, rounds):
        block = samples[i]
        check(block["job"] == job, "Wrong operation order")
        start, end, ms = block["stamp"]
        check(abs(end - start - ms) < 2, "Inconsistent elapsed clocks")
        block["elapsed"] = round(ms * 1000 / COUNT, 6)
        block["cpu"] = round(block["threadSeconds"] * 1e6 / COUNT, 6)
        for value in (block["elapsed"], block["cpu"], block["used"]):
            check(math.isfinite(value) and value > 0, "Invalid sample")
        peaks.append(block["used"])
    result["sampled_peak_js_bytes"] = max(peaks)
    for job in (*JOBS, "all"):
        warm = [s for s in samples[len(JOBS):] if job == "all" or s["job"] == job]
        for clock in ("elapsed", "cpu"):
            result[f"{job}_{clock}_us"] = median(s[clock] for s in warm)
    return result


def summarize(path, settings):
    with path.open() as log:
        info, *rows = map(json.loads, log)
    check(all(info[k] == v for k, v in settings.items()), "Inputs or settings changed")
    rival, pairs = info["rival"], info["pairs"]
    pages = {"candidate": [], rival: []}
    check(len(rows) == pairs * 2, "Incomplete comparison")
    for row, (pair, name) in zip(rows, schedule(pairs, rival)):
        check(row["pair"] == pair + 1 and row["client"] == name, "Wrong page order")
        pages[name].append(metrics(row, pair, info["rounds"]))
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(["metric", "candidate", rival, "change_pct", "wins", "ties", "pairs"])
    for key in pages["candidate"][0]:
        left, right = [[p[key] for p in trials] for trials in pages.values()]
        a, b = median(left), median(right)
        check(b > 0 and a > 0, "Unexpected median")
        writer.writerow([key, round(a, 6), round(b, 6), round((a / b - 1) * 100, 4),
                         sum(x < y for x, y in zip(left, right)),
                         sum(x == y for x, y in zip(left, right)), pairs])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("evidence", type=Path, help="directory from bench:competition --browser")
    parser.add_argument("--previous", type=Path, help="prior candidate bundle or evidence directory")
    parser.add_argument("--pairs", type=int, default=6)
    parser.add_argument("--quick", action="store_true", help="check the wiring with one short pair")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--out", type=Path, help="new JSONL file")
    mode.add_argument("--check", type=Path, help="recompute an existing JSONL file")
    args = parser.parse_args()
    if args.pairs < 2 or args.pairs % 2:
        parser.error("--pairs must be even and at least 2")
    rival = "previous" if args.previous else "binance-api-node"
    if args.previous:
        reference = (bundle(args.previous, "candidate") if args.previous.is_dir()
                     else args.previous.read_bytes())
    else:
        reference = bundle(args.evidence, "single")
    inputs = {
        "candidate": bundle(args.evidence, "candidate"),
        rival: reference,
        "fixture": (HERE.parents[2] / "src/__tests__/frames/binance-reads.json").read_bytes(),
        "page": (HERE / "page.js").read_bytes(),
    }
    settings = dict(sha256={k: digest(v) for k, v in inputs.items()}, count=COUNT,
                    rival=rival, pairs=1 if args.quick else args.pairs,
                    rounds=2 if args.quick else 15)
    if args.quick:
        print("Quick diagnostic only. Discard these timings.", file=sys.stderr)
    if args.out:
        collect(args.out, inputs, settings)
    summarize(args.out or args.check, settings)


if __name__ == "__main__":
    main()
