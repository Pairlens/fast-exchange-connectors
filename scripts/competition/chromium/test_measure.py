# Copyright (c) 2026 Juan Ignacio Molina Estrada
# SPDX-License-Identifier: MIT
"""Run with python3 -B scripts/competition/chromium/test_measure.py."""

import hmac
import json
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory

from measure import GAP_NS, INTERLEAVED, bundle, digest, schedule, summarize, verify


class BrowserTests(unittest.TestCase):
    def test_orders(self):
        message = ("symbol=BTCUSDT&side=SELL&type=LIMIT&quantity=0.012&price=49000&"
                   "newClientOrderId=web-order-8&newOrderRespType=RESULT&"
                   "timeInForce=GTC&timestamp=10000&recvWindow=5000")

        def wire(text):
            tag = hmac.digest(b"offline-example", text.encode(), "sha256").hex()
            url = f"https://api.binance.com/api/v3/order?{text}&signature={tag}"
            return [url, "POST", "offline", ""]

        verify("limit", 8, wire(message), [10000, 10010])
        for bad in [message.replace("49000", "49001"), message + "&symbol=BTCUSDT",
                    message.replace("SELL", "BUY"), message.replace("10000", "5000")]:
            with self.assertRaises(ValueError):
                verify("limit", 8, wire(bad), [10000, 10010])
        invalid = wire(message)
        invalid[0] += "0"
        with self.assertRaisesRegex(ValueError, "signature"):
            verify("limit", 8, invalid, [10000, 10010])

    def test_bundle_integrity(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            name = "browser/candidate-binance.js"
            (root / "browser").mkdir()
            (root / name).write_bytes(b"first")
            (root / "SHA256SUMS").write_text(f"{digest(b'first')}  {name}\n")
            self.assertEqual(bundle(root, "candidate"), b"first")
            (root / name).write_bytes(b"second")
            with self.assertRaisesRegex(ValueError, "Unexpected bytes"):
                bundle(root, "candidate")

    def test_interleaved_blocks(self):
        settings = dict(rounds=2, pairs=1, rival="previous", protocol=INTERLEAVED, gapNs=GAP_NS)
        pages = [dict(client=client, pair=1, before=dict(usedSize=3, backingStorageSize=2),
                      after=dict(usedSize=13, backingStorageSize=6), imported=40,
                      samples=[]) for client in ("candidate", "previous")]
        for i, job in enumerate(("market", "limit", "cancel") * 2):
            for position, page in enumerate(reversed(pages) if i % 2 else pages):
                page["samples"].append(dict(job=job, stamp=[0, 2, 2], used=50,
                                            threadSeconds=0.001, startNs=i * (GAP_NS + 1) + position))

        with TemporaryDirectory() as tmp:
            log = Path(tmp) / "blocks.jsonl"

            def run(expected):
                log.write_text("".join(json.dumps(r) + "\n" for r in [settings, *pages]))
                output = StringIO()
                with redirect_stdout(output):
                    summarize(log, expected)
                return output.getvalue()

            self.assertIn("market_elapsed_us,10.0,10.0,0.0,0,1,1", run(settings))
            with self.assertRaisesRegex(ValueError, "protocol"):
                run(dict(rounds=2, pairs=1, rival="previous"))
            for first, second in [(GAP_NS, GAP_NS + 2), (GAP_NS + 2, GAP_NS + 1)]:
                # The previous client leads in the second block, after the gap.
                pages[1]["samples"][1]["startNs"] = first
                pages[0]["samples"][1]["startNs"] = second
                with self.assertRaisesRegex(ValueError, "block order or missing gap"):
                    run(settings)

    def test_rescoring(self):
        self.assertEqual(list(schedule(2, "previous")),
                         [(0, "candidate"), (0, "previous"),
                          (1, "previous"), (1, "candidate")])
        settings = dict(rounds=2, pairs=1, rival="previous")
        blocks = [dict(job=job, stamp=[0, ms, ms], used=50, threadSeconds=0.001)
                  for ms in (8, 2) for job in ("market", "limit", "cancel")]
        rows = [dict(client=client, pair=1, before=dict(usedSize=3, backingStorageSize=2),
                     after=dict(usedSize=13, backingStorageSize=6), imported=40,
                     samples=blocks) for client in ("candidate", "previous")]
        with TemporaryDirectory() as tmp:
            log = Path(tmp) / "measurements.jsonl"

            def run():
                log.write_text("".join(json.dumps(r) + "\n" for r in [settings, *rows]))
                output = StringIO()
                with redirect_stdout(output):
                    summarize(log, settings)
                return output.getvalue()

            result = run()
            self.assertIn("retained_total_bytes,14,14,0.0,0,1,1", result)
            self.assertIn("limit_elapsed_us,10.0,10.0,0.0,0,1,1", result)
            blocks.pop()
            with self.assertRaisesRegex(ValueError, "Incomplete page"):
                run()
            rows.pop()
            with self.assertRaisesRegex(ValueError, "Incomplete comparison"):
                run()


if __name__ == "__main__":
    unittest.main()
