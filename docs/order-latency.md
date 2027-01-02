# Signed Binance Spot order latency

This is a historical result. The [first run of the weekly benchmark](benchmark-results.md) checked a newer build and passed 58 of 64 combinations.

**All 64 balanced combinations passed all 18 targets.** The smallest lead across 1,152 comparisons was 15.90%. It occurred for limit sell completion at p99 in launches 7, 5 and 9. Fast Exchange Connectors took 93.170 microseconds and the fastest rival took 110.781. Market buy completion at p99 cleared the target in all 64 combinations, with a minimum lead of 18.62%, up from 5.21% on the previous branch.

This passes the 10% goal for local signed Binance Spot order latency in this benchmark. It does not measure internet latency, exchange processing time or speed on other venues. A worldwide performance claim needs broader evidence.

## How to read the results

We measured three operations at two points, each at p50, p95 and p99. For each of these 18 targets we compared our elapsed time against 90% of the fastest competing time in that row. The threshold is inclusive and uses the unrounded times.

We compared Fast Exchange Connectors in `c1c2993` with CCXT 4.6.0, binance-api-node 0.13.11, @binance/spot 35.0.3 and binance 3.9.0 with both its default signer and its supported custom signer using Node HMAC. The fastest rival in all 18 pooled rows was binance-api-node. Across individual triples, binance-api-node led the other competitors in 1,134 comparisons and binance with Node HMAC led in 18.

We ran twelve fresh processes sequentially on a shared Linux x64 host with Node 24.22.3. We used the original timing harness, warmups, rotation schedule and sample counts. The primary panel contains 43,200 timed calls per operation and client configuration, or 777,600 in total. No samples were removed. All requests used dummy keys and local simulated replies. No live orders were placed.

## All 18 targets

Times are in microseconds. The previous column gives our timings from the [previous panel](https://github.com/Pairlens/fast-exchange-connectors/blob/d4de6f8/docs/order-latency.md). The new, best rival and CCXT columns give pooled times from this panel. The two panels ran at different times on a shared host. The pooled lead and minimum lead are the reductions in elapsed time from the fastest rival in the full panel and the least favorable balanced triple respectively.

| Operation             | Percentile | Previous |    New | Best rival |    CCXT | Pooled lead | Minimum lead | Passes |
| --------------------- | ---------- | -------: | -----: | ---------: | ------: | ----------: | -----------: | -----: |
| Market buy dispatch   | p50        |   8.0175 |  7.742 |     15.168 |   31.12 |      48.96% |       47.71% |  64/64 |
| Market buy dispatch   | p95        |    17.24 | 14.458 |     38.737 |  93.914 |      62.68% |       46.35% |  64/64 |
| Market buy dispatch   | p99        |   75.206 | 65.368 |     93.294 | 210.957 |      29.93% |       19.18% |  64/64 |
| Market buy completion | p50        |   12.431 | 11.433 |     20.659 |  44.045 |      44.66% |       43.33% |  64/64 |
| Market buy completion | p95        |   28.751 | 22.019 |     53.015 |  132.86 |      58.47% |       48.37% |  64/64 |
| Market buy completion | p99        |  105.782 | 85.467 |    116.309 | 274.011 |      26.52% |       18.62% |  64/64 |
| Limit sell dispatch   | p50        |    8.364 |  8.182 |     16.493 |  31.043 |      50.39% |       48.86% |  64/64 |
| Limit sell dispatch   | p95        |   12.912 | 13.834 |     29.019 |  77.937 |      52.33% |       39.44% |  64/64 |
| Limit sell dispatch   | p99        |   54.382 | 70.503 |      96.58 | 177.986 |      27.00% |       16.24% |  64/64 |
| Limit sell completion | p50        |  11.9315 | 11.845 |     22.033 |  41.638 |      46.24% |       44.37% |  64/64 |
| Limit sell completion | p95        |   19.163 | 21.492 |     45.909 |  103.86 |      53.19% |       33.70% |  64/64 |
| Limit sell completion | p99        |   71.529 |  89.78 |    122.044 |  222.34 |      26.44% |       15.90% |  64/64 |
| Cancel dispatch       | p50        |    4.969 |  4.829 |     10.544 |  18.365 |      54.20% |       53.49% |  64/64 |
| Cancel dispatch       | p95        |    8.554 |  8.318 |     17.399 |   45.91 |      52.19% |       47.61% |  64/64 |
| Cancel dispatch       | p99        |   47.004 | 44.933 |     69.559 | 129.378 |      35.40% |       26.74% |  64/64 |
| Cancel completion     | p50        |    7.159 |  6.886 |     15.931 |  27.641 |      56.78% |       56.14% |  64/64 |
| Cancel completion     | p95        |    12.18 | 11.775 |     28.756 |  70.029 |      59.05% |       52.95% |  64/64 |
| Cancel completion     | p99        |    58.76 | 57.193 |     92.432 |  174.26 |      38.12% |       27.18% |  64/64 |

## Repeatability

A balanced triple uses one launch from each of three starting rotations. Each rotation occurred four times, giving 4 × 4 × 4 = 64 possible triples. Each triple pools 10,800 calls per operation per client. We selected the fastest rival separately for each triple and target. The combinations share samples. They do not represent 64 independent trials or establish the probability of passing in production.

| Consecutive group | Targets passed | Market buy p99 dispatch lead | Market buy p99 completion lead |
| ----------------- | -------------: | ---------------------------: | -----------------------------: |
| 1                 |          18/18 |                       21.39% |                         21.41% |
| 2                 |          18/18 |                       32.16% |                         26.02% |
| 3                 |          18/18 |                       37.12% |                         30.65% |
| 4                 |          18/18 |                       31.13% |                         19.52% |

The independent check sorted the timings as integer nanoseconds and compared the exact median or nearest rank against the fastest rival. It agreed with the JavaScript scorer on all 1,152 decisions and all 64 minimum margins. The previous scorer produced the same pooled CSV, and the new scorer reproduced 61/64 on the previous panel.

### What changed between trials

Each row below represents twelve separate launches. No launch carried over between versions.

| Order path                                              | Combinations passing all targets | Smallest lead | Weakest target            |
| ------------------------------------------------------- | -------------------------------: | ------------: | ------------------------- |
| Previous branch at `d4de6f8`                            |                            61/64 |         5.21% | Market buy completion p99 |
| First fill and validation changes                       |                            51/64 |        -7.01% | Market buy completion p99 |
| Short number parser and signing buffer reuse            |                            63/64 |         7.30% | Cancel dispatch p99       |
| Direct cancellation for a single destination            |                            60/64 |         0.37% | Market buy completion p99 |
| Separate signed requests and simpler Binance formatting |                            64/64 |        15.90% | Limit sell completion p99 |

Tail latency on the shared host varied between runs. The table shows the path to the measured result. It cannot isolate how much each change contributed. As a cross-check, we alternated the previous branch and the final order path within four Node processes, with 48,000 timed market buys per version and no pacing. In that separate test, dispatch p99 fell from 58.10 to 49.48 microseconds and completion p99 fell from 90.62 to 72.17. Those calls are excluded from the competitor comparison.

A separate three-launch burst test of the installed package passed all 18 targets without the pause between blocks. Market buy p99 took 62.587 versus 90.917 microseconds at dispatch and 84.286 versus 114.022 at completion. The burst calls do not enter any of the 64 combinations.

## What changed

- The order validator checks each field on the order itself without allocating a list of field names. It creates the additional order description only for rules that use it. The request path checks signed headers without a temporary array and reuses an error handler for key cooldowns.
- Short unsigned decimal strings accumulate at most 15 digits exactly before conversion to a bigint. Larger values, signs, whitespace and exponents keep the general parser. Scaling reuses a bounded set of powers of ten. Average prices that divide exactly to whole numbers skip the fractional formatting. All other prices retain the existing exact division and truncation rules.
- Signing can reuse a byte view when the UTF-8 length is unchanged. Each message is encoded and signed afresh. Used bytes are cleared after signing.
- Signed requests go directly to their own transport or page sequence. Public reads retain duplicate suppression. Single-destination cancellations skip the loop over possible endpoints. Empty, missing and ambiguous replies keep their distinct recovery rules.

## Correctness and browser sizes

The source and installed package each passed 1,756 tests across 67 files. We checked 29 typed entry points, their runtime exports and entry declarations, six README examples on TypeScript 5, 6 and 7, and all 21 adapters offline. Formatting, type checking, the package build and package lint passed. No live venue was asked to accept an order.

Against `d4de6f8`, the additional checks matched 60,200 order validations, 116,964 simulated market fill responses or errors, 110,224 exact divisions, 28,672 Binance Spot and Futures request descriptions and signatures, and 7,478 complete signed requests. We also independently checked 20,352 HMAC outputs. After the latency trials, six other adapter modules adopted the same exact quotient helper. All 39 local JavaScript modules loaded by the Binance benchmark were byte identical to the final build.

The npm archive grew by 412 bytes from 225,594 to 226,006. Unpacked size grew from 781,260 to 782,589 bytes. We built a live price page and a trading page for each of the 21 adapters with esbuild, Bun, Vite 7, Vite 8 and webpack. All 210 builds remain smaller in all three measures than `main` at `b0d5018` (v0.2.3). The table shows the change in bytes from the previous performance branch at `d4de6f8`. A positive value means a larger download.

| Page        | Builds |     Minified |         Gzip |      Brotli |
| ----------- | -----: | -----------: | -----------: | ----------: |
| Live prices |    105 |  +31 to +359 |   -7 to +144 | -54 to +182 |
| Trading     |    105 | +431 to +619 | +144 to +281 | +40 to +313 |

The combined esbuild results show minified, gzip and Brotli bytes in that order. The combined trading bundle grew by 252 bytes gzip from the previous branch. All three builds remain smaller than on `main`. The smallest difference is 19 bytes for Brotli with every export included.

| Combined page              |                        Main |             Previous branch |                         New |
| -------------------------- | --------------------------: | --------------------------: | --------------------------: |
| All 21 live price adapters |   169,698 / 60,704 / 52,828 |   159,957 / 59,329 / 51,738 |   160,304 / 59,450 / 51,760 |
| All 21 trading adapters    | 399,734 / 146,712 / 121,922 | 388,157 / 144,855 / 120,684 | 388,754 / 145,107 / 121,041 |
| All 29 entry points        | 401,947 / 147,651 / 122,532 | 392,785 / 146,798 / 122,266 | 393,382 / 147,067 / 122,513 |

## How to reproduce the order trials

Use the repository root at commit `c1c2993`, Node 24.22.3 and Bun 1.5.0 to reproduce the six-client comparison. The [current benchmark](benchmark.md) includes YGCC, uses fourteen measured rounds and requires an additional install directory after `"$work/single"`. The comparison clients go into temporary projects. None ships with the library. Each CSV contains all timed requests for one launch. Set `--quick` on both scripts for a wiring check.

```bash
set -eu
bun install --frozen-lockfile
bun run build
work=$(mktemp -d)
for dir in unified specialists single; do
  mkdir "$work/$dir"
  echo '{"private":true}' > "$work/$dir/package.json"
done
npm install --prefix "$work/unified" --ignore-scripts --no-save ccxt@4.6.0
npm install --prefix "$work/specialists" --ignore-scripts --no-save binance@3.9.0 @binance/spot@35.0.3 axios@1.23.0
npm install --prefix "$work/single" --ignore-scripts --no-save binance-api-node@0.13.11

for group in a b c d; do
  for n in 0 1 2; do
    RUN=$n node scripts/competition/binance-orders.mjs dist \
      "$work/specialists" "$work/unified" "$work/single" > "$work/group-$group-$n.csv"
  done
done
for n in 0 1 2; do
  RUN=$n node scripts/competition/binance-orders.mjs dist \
    "$work/specialists" "$work/unified" "$work/single" --burst > "$work/burst-$n.csv"
done
node scripts/competition/summarize-orders.mjs "$work/burst-"*.csv
node scripts/competition/summarize-orders.mjs --consistent --combinations "$work/group-"*.csv
```

The last command checks all 64 balanced triples, the four consecutive groups and the pooled result. `--combinations` takes exactly twelve full, clock-bounded runs. It infers the starting rotations and requires four of each. The order of files determines the run numbers, starting at one. `--consistent` also checks each consecutive group of three, so list the files in their original order. Both options reject repeated paths and duplicate data. Add `--json` for the run numbers, minimum lead and every miss in each triple. For one balanced triple, use `--gate` alone.

Run `node --test scripts/competition/check-order-combinations.mjs` to test the scorer. The test includes a panel where only one of the 64 triples misses, even though its displayed lead rounds to 10.00%. To compare against the previous branch, build `d4de6f8` in a separate checkout and pass its `dist` directory to the current script. Keep the results separate.

## What the timer includes

- The clock starts immediately before the public client call, with a warm account and a loaded BTC/USDT market. The unified clients use market names. The specialists use the exchange symbol. All clients sign each request with dummy credentials. Fast Exchange Connectors validates the order and applies request weights. The test allows ample budget and disables CCXT throttling. No client waits for a real venue.
- Dispatch ends when the in-memory HTTP transport receives a request. Completion ends when the public call resolves after processing the synthetic reply. Each library returns its usual result. The official SDK reads its response through `.data()`. A transport hook replaces `node-fetch` in the benchmark process for binance-api-node. The harness blocks outgoing sockets.
- The simulated orders buy 0.012 BTC at market or sell 0.012 BTC at a limit of 49,000 USDT. Cancellations use an exchange order number. Calls have fresh IDs of matching length. Outside the timer, the script verifies a single request, HTTP method and route, API key, signature, timestamp, order fields and matching results. These are local timings. They exclude DNS, TLS, exchange queues, matching, settlement and the time until a fill arrives.
- Each fresh Node process runs four warmup and twelve measured rounds per operation. Each client submits 300 calls in sequence per round. Clients rotate through the six positions, with three different starting orders across launches. The primary schedule spaces each client's block starts by at least 320 ms. This keeps the connector's increasing signing clock within the test window. The separate burst test removes this pause and relaxes the clock check. Its timestamps can run ahead of wall time.
- The script pools individual calls, uses the median and nearest ranks for p95 and p99 and keeps all timed samples, including stalls. It selects the fastest competing client independently for each metric. The host is shared. Results can move between launches. This workload does not establish production throughput or performance at other venues.
