# Trading speed and the 2% browser budget

We tested `72eba8d` against published v0.2.3 and the clients listed below. The previous branch head was `189ee65`. Use the commit and the archive integrity to identify each build. Both connector packages report version 0.2.3.

**Ready for review under the 2% browser budget.** The connector won 19/19 comparable CPU workloads. All three signed-order panels met the 10% target in all 64 combinations. The narrowest lead was 20.89%. Median Node peak RSS was 3.96% lower than binance-api-node and 5.09% lower in the separate repeat. Chromium elapsed time fell from 25 to 20 µs per order compared with the previous branch. All 210 browser builds stayed within budget.

The compressed npm archive is the only failed weekly target. The weekly workflow will still report a failure while that target is unmet. The Node build adds 98,644 bytes to the archive. Chromium retained 12.53% more JavaScript heap than binance-api-node after collection. A claim of being the fastest TypeScript connector in the world would go beyond the evidence.

## What changed

Node now loads a split ES module build through the public package exports. Browser bundlers, Bun and Deno still receive the individual modules. This preserves tree shaking and keeps the extra Node code out of browser downloads. The benchmark resolves the installed Node entry points for both connector versions. The timing rules and the npm size targets are unchanged.

In browsers, urgent Binance Spot and Futures requests use the portable synchronous signer. Ordinary requests continue to use Web Crypto when available. The signer handles key rotation, concurrent requests, re-entry and account closure. The tests cover these cases.

## Signed orders on Node

We used a shared Linux x64 host with Node 24.22.3, Bun 1.5.0 and npm 11.19.1. The rivals were CCXT 4.6.0, binance 3.9.0 with its default and Node HMAC signers, @binance/spot 35.0.3 and binance-api-node 0.13.11. All trials used dummy credentials and offline replies. The measurements include local signing and request handling. They exclude network transit, exchange queues and fills.

Each panel timed 777,600 Binance Spot calls across 12 fresh launches. The three operations were market buy, limit sell and cancellation. We measured time to transport handoff and completion at p50, p95 and p99. A pass requires at most 90% of the fastest rival’s time on that measurement. The 64 combinations select one launch from each of three rotations and overlap within a panel. Each combination must pass all 18 tests.

| Run          | Pooled | Groups | Combinations | Minimum lead |              Weakest test | Branch µs |       Best rival | Rival µs |
| ------------ | -----: | -----: | -----------: | -----------: | ------------------------: | --------: | ---------------: | -------: |
| Initial      |  18/18 |    4/4 |        64/64 |      20.889% |        Cancel handoff p99 |   101.643 | binance-api-node |  128.482 |
| Full rerun   |  18/18 |    4/4 |        64/64 |      20.942% | Market buy completion p99 |   184.308 | binance-api-node |  233.130 |
| Confirmation |  18/18 |    4/4 |        64/64 |      22.555% |        Cancel handoff p99 |   102.513 | binance-api-node |  132.369 |

The initial run completed the order and CPU panels, then stopped because a candidate request timestamp fell outside the allowed window in the memory test. We kept both completed panels and restarted the full benchmark. The archive and dependency locks matched byte for byte. Only complete memory runs enter the results. We could not reproduce the timestamp failure in the full rerun or the six extra pairs. Its cause is still unknown. No timestamp or latency threshold changed.

The next table shows the pooled tail latencies from the full rerun. Each row uses the fastest rival for that operation, stage and percentile.

| Operation  | Stage      | Percentile | Branch µs |       Best rival | Rival µs |   Lead |
| ---------- | ---------- | ---------- | --------: | ---------------: | -------: | -----: |
| Market buy | Handoff    | p95        |    21.467 | binance-api-node |   62.416 | 65.61% |
| Market buy | Handoff    | p99        |   112.440 | binance-api-node |  214.789 | 47.65% |
| Market buy | Completion | p95        |    39.954 | binance-api-node |   92.578 | 56.84% |
| Market buy | Completion | p99        |   185.853 | binance-api-node |  290.344 | 35.99% |
| Limit sell | Handoff    | p95        |    21.214 | binance-api-node |   64.325 | 67.02% |
| Limit sell | Handoff    | p99        |   108.558 | binance-api-node |  221.937 | 51.09% |
| Limit sell | Completion | p95        |    34.335 | binance-api-node |   92.664 | 62.95% |
| Limit sell | Completion | p99        |   157.596 | binance-api-node |  302.736 | 47.94% |
| Cancel     | Handoff    | p95        |    12.032 | binance-api-node |   29.855 | 59.70% |
| Cancel     | Handoff    | p99        |    88.533 | binance-api-node |  143.378 | 38.25% |
| Cancel     | Completion | p95        |    20.141 | binance-api-node |   52.059 | 61.31% |
| Cancel     | Completion | p99        |   114.225 | binance-api-node |  207.639 | 44.99% |

## CPU per operation

The full run won 19/19 comparable CPU workloads against competitors and 18/19 against v0.2.3. The initial run gave the same result. The smallest CPU lead over an equivalent competitor was 4.11% for 300 Binance candles. The 10% target applies to the signed order latency tests. The numbers below are median microseconds of calling-thread CPU. The four Binance SDK comparisons require numeric results from each library. When the SDK returns raw strings without numeric conversion, it wins the 2,000-level book and 300-candle comparisons. The [weekly benchmark](benchmark.md) shows those additional comparisons separately.

| Workload                 |  v0.2.3 |  Branch |  Change | Best rival | Rival CPU |   Lead |
| ------------------------ | ------: | ------: | ------: | ---------: | --------: | -----: |
| OKX / ticker             |  10.841 |   7.370 | -32.01% |       CCXT |    20.170 | 63.46% |
| OKX / book               | 371.252 | 300.859 | -18.96% |       CCXT |   532.420 | 43.49% |
| OKX / candles            |  92.858 |  82.080 | -11.61% |       CCXT |   159.324 | 48.48% |
| OKX / trades             | 117.873 |  99.303 | -15.75% |       CCXT |   435.275 | 77.19% |
| OKX / market             |  34.186 |  15.723 | -54.01% |       CCXT |    42.980 | 63.42% |
| OKX / limit              |  30.116 |  13.531 | -55.07% |       CCXT |    41.386 | 67.31% |
| OKX / cancel             |  28.147 |  11.751 | -58.25% |       CCXT |    24.610 | 52.25% |
| Binance / ticker         |   9.315 |   6.358 | -31.74% |       CCXT |    18.784 | 66.15% |
| Binance / book           | 994.012 | 743.129 | -25.24% |       CCXT |  1264.128 | 41.21% |
| Binance / candles        |  90.624 |  88.562 |  -2.28% |       CCXT |   167.791 | 47.22% |
| Binance / trades         |  85.516 |  82.304 |  -3.76% |       CCXT |   413.701 | 80.11% |
| Binance / market         |  32.426 |  10.604 | -67.30% |       CCXT |    58.218 | 81.79% |
| Binance / limit          |  43.831 |  11.741 | -73.21% |       CCXT |    71.158 | 83.50% |
| Binance / cancel         |  34.364 |   9.970 | -70.99% |       CCXT |    46.354 | 78.49% |
| OKX / stream             |   6.303 |   6.408 |  +1.66% |       CCXT |    17.164 | 62.67% |
| Binance SDK / ticker     |   8.303 |   6.893 | -16.98% |    binance |    33.045 | 79.14% |
| Binance SDK / book57     |  31.508 |  21.747 | -30.98% |    binance |    53.865 | 59.63% |
| Binance SDK / book2000   | 614.375 | 479.085 | -22.02% |    binance |   534.535 | 10.37% |
| Binance SDK / candles300 | 369.537 | 275.279 | -25.51% |    binance |   287.081 |  4.11% |

The initial OKX book stream test used 1.89% more CPU than v0.2.3. The table shows the full rerun and three isolated checks, with the same recorded book, view checks and rotation schedule. The last row pools all 54 rounds from the three extra launches.

| OKX stream   | v0.2.3 µs | Branch µs |  Change | CCXT µs |
| ------------ | --------: | --------: | ------: | ------: |
| Full rerun   |     6.303 |     6.408 |  +1.66% |  17.164 |
| Check 1      |     4.921 |     4.469 |  -9.19% |  13.319 |
| Check 2      |     4.834 |     4.415 |  -8.68% |  12.376 |
| Check 3      |     4.939 |     4.413 | -10.64% |  13.214 |
| Three checks |     4.911 |     4.428 |  -9.84% |  12.788 |

The pooled median CPU time was 9.84% lower than v0.2.3 in the three isolated checks. On this host the full benchmark measured 6.408 µs per update for the branch and 6.303 µs for v0.2.3. We would avoid claiming a speedup for this stream.

## Head to head with binance-api-node

These additional trials use the same signed Binance Spot workloads with checked order fields and signatures. Values are median CPU microseconds per operation. The Node measurements cover six fresh launches. Chromium 156 uses six alternating pairs of fresh pages.

| Operation  |   Node | Node rival | Wins | Chromium | Chromium rival | Wins |
| ---------- | -----: | ---------: | ---: | -------: | -------------: | ---: |
| Market buy | 19.651 |     41.800 |  6/6 |   25.396 |         76.709 |  6/6 |
| Limit sell | 16.025 |     38.734 |  6/6 |   21.122 |         79.174 |  6/6 |
| Cancel     | 15.617 |     36.067 |  6/6 |   20.915 |         60.686 |  6/6 |

Each Node process or browser page in the memory test made 9,000 requests. The Node score uses the median of five processes per client. The repeat alternated which client ran first for six pairs. Node peak RSS covers the whole process. Node retention includes heap and array buffers. Chromium reports JavaScript heap sampled after each block and after two forced collections with the account open. Its sampled peak can miss spikes inside a block.

| Metric in bytes                        |     Branch | binance-api-node |  Change | Wins |
| -------------------------------------- | ---------: | ---------------: | ------: | ---: |
| Node peak RSS                          | 60,805,120 |       63,311,872 |  -3.96% |  5/5 |
| Node peak RSS repeat                   | 59,471,872 |       62,660,608 |  -5.09% |  6/6 |
| Node retained                          |  1,271,176 |        3,844,064 | -66.93% |  5/5 |
| Chromium sampled peak                  |  3,966,714 |       10,087,138 | -60.68% |  6/6 |
| Chromium retained                      |    732,776 |          651,176 | +12.53% |  0/6 |
| Chromium retained with backing storage |    865,019 |          789,269 |  +9.60% |  0/6 |

IDs used ordered counters. Reused or irregular IDs and late replies may require more storage. The Node and browser memory figures measure different things and should only be compared within a row.

## Browser speed

The earlier fast build was `a4c3d47`. Each comparison in the first table used four alternating pairs of fresh Chromium pages. Each page ran 15 blocks of 200 calls per operation. CPU and elapsed medians omit the first block per operation. Separate comparisons can give different absolute timings for the same build. Lower is better in every row.

| Metric                       |   189ee65 |    Branch |  Change |   a4c3d47 |    Branch |  Change | a4c3d47 isolated |    Branch |  Change |
| ---------------------------- | --------: | --------: | ------: | --------: | --------: | ------: | ---------------: | --------: | ------: |
| Market buy CPU µs            |    25.064 |    21.735 | -13.28% |    25.045 |    25.538 |  +1.97% |           23.316 |    20.849 | -10.58% |
| Limit sell CPU µs            |    27.290 |    21.930 | -19.64% |    21.724 |    25.122 | +15.65% |           22.041 |    21.674 |  -1.67% |
| Cancel CPU µs                |    23.945 |    19.177 | -19.91% |    18.426 |    19.541 |  +6.05% |           17.599 |    16.642 |  -5.43% |
| Elapsed time µs              |    25.000 |    20.000 | -20.00% |    21.250 |    20.000 |  -5.88% |           20.000 |    20.000 |  +0.00% |
| Sampled peak bytes           | 6,191,840 | 3,990,998 | -35.54% | 4,409,526 | 3,784,258 | -14.18% |        4,299,012 | 3,826,592 | -10.99% |
| Retained JS bytes            |   646,452 |   731,788 | +13.20% | 1,241,332 |   733,124 | -40.94% |        1,243,280 |   732,672 | -41.07% |
| JS and backing storage bytes |   776,862 |   864,031 | +11.22% | 1,331,392 |   865,367 | -35.00% |        1,333,340 |   864,915 | -35.13% |

The branch took 20.00 µs per order against 75.00 µs for binance-api-node. Median elapsed time across the three operations fell 20.00% from the previous branch. The millisecond clock resolves 5 µs per call in a block. In the isolated repeat we also timed each block with `performance.now()`. This gave 18.500 µs per order against 18.250 µs for the earlier fast build (+1.37%).

We added eight pairs after the four original pairs split evenly on the finer timer. These eight measured 17.750 versus 18.125 µs. The table below includes all 12 pairs measured with that timer. We use the median per page and then the median across pages. Ties count separately.

| Operation  | Branch µs | a4c3d47 µs | Change | Pairs won | Pairs tied |
| ---------- | --------: | ---------: | -----: | --------: | ---------: |
| All orders |    18.000 |     18.250 | -1.37% |      7/12 |          0 |
| Market buy |    18.875 |     20.875 | -9.58% |      9/12 |          0 |
| Limit sell |    20.750 |     20.250 | +2.47% |      5/12 |          0 |
| Cancel     |    13.375 |     13.500 | -0.93% |      5/12 |          1 |

Overall browser speed recovered to the level of the earlier fast build. Market buys took 9.58% less time and limit sells took 2.47% more. The overall difference was only 0.25 µs, with the branch ahead in seven of twelve pairs. Other tests ran on the host during the initial comparisons. Small differences can change direction between runs.

## Browser downloads and npm

All 630 individual page measurements met the 2% growth ceiling relative to v0.2.3. We built a prices page and a trading page for each of 21 adapters in esbuild, Bun, Vite 7, Vite 8 and webpack. All 105 price builds and 95 of 105 trading builds shrank in every measure. The largest increase was 1.13% for Binance trading with Vite 8 and Brotli, from 31,391 to 31,745 bytes.

The following sizes use esbuild 0.28.2 and show minified, gzip and Brotli bytes in that order. The first two entries are the weekly benchmark factories. The last three cover the package as a whole.

| Entry           |                      v0.2.3 |                     189ee65 |                     72eba8d |       Change from v0.2.3 |
| --------------- | --------------------------: | --------------------------: | --------------------------: | -----------------------: |
| Binance         |    96,444 / 37,100 / 33,324 |    89,864 / 36,944 / 33,215 |    90,522 / 37,166 / 33,438 | -6.14% / +0.18% / +0.34% |
| Binance and OKX |   110,412 / 42,262 / 37,924 |   103,894 / 42,248 / 37,901 |   104,104 / 42,336 / 38,021 | -5.71% / +0.18% / +0.26% |
| Full prices     |   169,698 / 60,704 / 52,828 |   160,691 / 59,602 / 51,924 |   160,691 / 59,602 / 51,924 | -5.31% / -1.82% / -1.71% |
| Full trading    | 399,734 / 146,712 / 121,922 | 390,744 / 145,917 / 121,717 | 391,004 / 146,022 / 121,890 | -2.18% / -0.47% / -0.03% |
| All exports     | 401,947 / 147,651 / 122,532 | 395,370 / 147,876 / 123,264 | 395,630 / 147,947 / 123,493 | -1.57% / +0.20% / +0.78% |

The Binance plus OKX factory used 42,336 gzip bytes against 189,454 for CCXT. The single Binance factory was 13 bytes smaller with gzip than binance-api-node and 1,734 bytes larger with Brotli. A one-exchange result cannot establish a universal browser size ranking. Both the full trading and full prices pages shrank in every measure relative to v0.2.3.

The npm archive grew from 174,248 to 272,892 bytes (+56.61%) against 124,401 bytes for binance-api-node. Unpacked, the connector measured 826,733 bytes, only 363 bytes smaller than binance-api-node. The npm measurements exclude dependencies.

## Correctness and reproduction

All 1,778 tests passed on source and again on installed JavaScript. An additional 1,093 tests exercised the generated Node entry points under Bun, including all 647 order tests across 17 suites. Node 22 and 24 matched the previous branch on all 29 runtime entries, 66 exported values and 28,672 signed Binance Spot and Futures request descriptions each. The 164 typed symbols and 184 reachable public declaration bodies matched. The README examples compiled in TypeScript 5, 6 and 7. Formatting, type checks, package lint and the 16 benchmark tests passed. These checks do not certify every live exchange operation.

Run the [weekly benchmark](benchmark.md) from the tested commit, then repeat the [order experiment](order-latency.md) to check stability. Use `bun run bench:sites --max-growth-percent 2` for the five browser builders. The additional Chromium, stream and memory trials are separate from the weekly verdict. A quick replay reproduced the dependency locks, package sizes and all seven browser artifacts byte for byte. Only full runs count toward the performance targets.
