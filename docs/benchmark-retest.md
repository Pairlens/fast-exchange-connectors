# Connector performance retest

**Keep the branch open.** Commit `bed50e4` passed 3 of 3 complete latency panels at the 10% target and won 19 of 19 comparable CPU workloads. Node peak RSS was 2.82% higher than binance-api-node and 6.10% higher in a separate repeat. Chromium matched the previous branch on elapsed time but took 23.08% longer than the earlier fast build. Five of 210 browser builds and the all-exports bundle still exceeded at least one size limit. These results do not support an unqualified fastest-connector claim.

The reference is the published v0.2.3 release on main. The previous performance branch was `84a0fe4`. These builds share a package version, so use the commit and the archive integrity in the benchmark locks to distinguish them.

On this host, the connector used at least 10% less time than the fastest tested client on all 18 local Binance Spot order measurements across three panels. The clients were CCXT, binance, binance with native HMAC, @binance/spot and binance-api-node. The repeat panels used the same locked installations on the same host. A new environment or client release could change the result.

## Signed Binance Spot orders

Each panel measures 777,600 signed calls over twelve independent launches and six client configurations. Each three-launch combination uses one launch from each of three client orderings. Within a panel the 64 combinations overlap. Every combination must meet all 18 comparisons. We measure the time until the request reaches the transport and until the caller receives the result at p50, p95 and p99 for three operations. A pass requires at most 90% of the fastest competitor’s time.

| Panel    | Pooled | Combinations | Minimum lead |        Weakest comparison | Branch µs | Rival µs |
| -------- | -----: | -----------: | -----------: | ------------------------: | --------: | -------: |
| Primary  |  18/18 |        64/64 |      17.395% |     Cancel completion p99 |   103.051 |  124.751 |
| Repeat 1 |  18/18 |        64/64 |      19.158% | Market buy completion p99 |   105.155 |  130.074 |
| Repeat 2 |  18/18 |        64/64 |      14.981% | Limit sell completion p99 |   121.193 |  142.548 |

The table pools all twelve launches of the primary run. Times are in microseconds. The fastest rival in every row was binance-api-node. The full matrices identify the fastest rival in every cell.

| Operation  | Stage      | Percentile |  Branch |       Best rival | Rival time |   Lead |
| ---------- | ---------- | ---------- | ------: | ---------------: | ---------: | -----: |
| Market buy | dispatch   | p95        |  20.038 | binance-api-node |     49.347 | 59.39% |
| Market buy | dispatch   | p99        |  86.691 | binance-api-node |    150.183 | 42.28% |
| Market buy | completion | p95        |  35.034 | binance-api-node |     68.549 | 48.89% |
| Market buy | completion | p99        | 123.573 | binance-api-node |    197.235 | 37.35% |
| Limit sell | dispatch   | p95        |  15.567 | binance-api-node |     40.802 | 61.85% |
| Limit sell | dispatch   | p99        |  84.702 | binance-api-node |    154.161 | 45.06% |
| Limit sell | completion | p95        |  26.410 | binance-api-node |     56.623 | 53.36% |
| Limit sell | completion | p99        | 115.050 | binance-api-node |    194.233 | 40.77% |
| Cancel     | dispatch   | p95        |  10.670 | binance-api-node |     24.081 | 55.69% |
| Cancel     | dispatch   | p99        |  66.294 | binance-api-node |    103.222 | 35.78% |
| Cancel     | completion | p95        |  17.152 | binance-api-node |     40.955 | 58.12% |
| Cancel     | completion | p99        |  90.344 | binance-api-node |    137.482 | 34.29% |

In the previous review the primary panel missed the 10% target on one cancellation comparison. The corrected build cleared all 3,456 comparisons across three panels. The narrowest margin was 14.98% on p99 limit sell completion, at 121.193 µs against 142.548 µs for binance-api-node. Each p99 uses the 10,692nd sorted observation out of 10,800. The threshold was 128.2932 µs and 94 requests exceeded it, within the allowance of 108.

## Process and browser memory

The main Node comparison uses five fresh processes per client. Six additional head-to-head pairs alternate the order of the clients. Each run uses 9,000 requests. Peak RSS includes the runtime and native allocations. Retained Node memory is heap plus array buffers after collection, relative to the starting process. The account stays open.

| Metric in bytes                  |     Branch | binance-api-node |  Change | Wins |
| -------------------------------- | ---------: | ---------------: | ------: | ---: |
| Node peak RSS                    | 65,507,328 |       63,713,280 |  +2.82% |  0/5 |
| Node peak RSS, additional pairs  | 67,000,320 |       63,150,080 |  +6.10% |  0/6 |
| Node retained                    |  1,521,568 |        3,866,024 | -60.64% |  5/5 |
| Chromium retained JS             |    646,526 |          652,656 |  -0.94% |  6/6 |
| Chromium JS with backing storage |    776,936 |          790,749 |  -1.75% |  6/6 |
| Chromium sampled JS peak         |  6,236,090 |       10,275,780 | -39.31% |  6/6 |

In the additional trials, peak RSS ranged from 66,289,664 to 67,842,048 bytes on the branch and from 62,586,880 to 63,770,624 on binance-api-node. The shared host ran some validation jobs alongside the primary memory pass. The additional pairs ran separately. Browser peaks are samples between blocks. They exclude the rest of the Chromium process. The retained results use increasing numeric IDs. Reused, irregular or late IDs may require two maps and higher memory use, as described in the [previous report](benchmark-memory.md).

We tried bundling more of the internal Node modules together. The smaller Node-only prototype did not preserve the published runtime choices. A version that kept the runtime choices pulled account code into prices-only pages. Neither change shipped. The peak process target remains open.

## CPU and browser speed

The branch used less CPU than v0.2.3 on 19 of 19 tasks. The competitive score uses CCXT and equivalent numeric SDK results. The four extra raw SDK rows skip some conversion work. The SDK was faster when it returned unconverted values for the 2,000-level book and the 300-candle history.

| Operation              | v0.2.3 µs | Branch µs |      Best rival | Rival µs |   Lead |
| ---------------------- | --------: | --------: | --------------: | -------: | -----: |
| binance-sdk/book2000   |   614.692 |   470.792 | binance-numeric |  533.112 | 11.69% |
| binance-sdk/candles300 |   282.463 |   217.030 | binance-numeric |  246.353 | 11.90% |
| binance/book           |   838.306 |   685.091 |            ccxt | 1141.193 | 39.97% |
| okx/book               |   372.589 |   291.339 |            ccxt |  511.740 | 43.07% |
| binance/candles        |    74.996 |    66.300 |            ccxt |  129.828 | 48.93% |
| okx/cancel             |    19.692 |     9.910 |            ccxt |   20.302 | 51.18% |
| okx/candles            |    75.527 |    68.213 |            ccxt |  140.993 | 51.62% |
| binance-sdk/book57     |    23.661 |    19.401 | binance-numeric |   49.051 | 60.45% |
| okx/stream             |     4.998 |     4.695 |            ccxt |   13.258 | 64.59% |
| okx/ticker             |     8.309 |     6.306 |            ccxt |   18.172 | 65.30% |
| okx/market             |    27.622 |    12.507 |            ccxt |   37.187 | 66.37% |
| binance/ticker         |     8.354 |     6.161 |            ccxt |   18.603 | 66.88% |
| okx/limit              |    27.692 |    11.694 |            ccxt |   41.770 | 72.00% |
| binance/cancel         |    24.266 |     7.447 |            ccxt |   29.405 | 74.67% |
| okx/trades             |    87.073 |    79.133 |            ccxt |  317.601 | 75.08% |
| binance-sdk/ticker     |     8.657 |     6.842 | binance-numeric |   30.501 | 77.57% |
| binance/limit          |    30.410 |    10.514 |            ccxt |   50.603 | 79.22% |
| binance/market         |    29.672 |     8.756 |            ccxt |   42.587 | 79.44% |
| binance/trades         |    69.116 |    64.380 |            ccxt |  324.905 | 80.19% |

The direct comparisons with binance-api-node use calling-thread CPU in Node and main-thread CPU in Chromium. Chromium can perform part of signing on other threads. The values are median microseconds per call across six launches or page pairs.

| Operation  |   Node | Node rival | Wins | Chromium | Chromium rival | Wins |
| ---------- | -----: | ---------: | ---: | -------: | -------------: | ---: |
| Market buy | 15.507 |     31.722 |  6/6 |   25.668 |         53.926 |  6/6 |
| Limit sell | 11.794 |     28.642 |  6/6 |   25.921 |         56.896 |  6/6 |
| Cancel     |  9.542 |     21.034 |  6/6 |   22.183 |         43.161 |  6/6 |

In the same six Chromium pairs, the median elapsed time was 25 µs for the branch and 60 µs for binance-api-node.

Each browser comparison below uses four alternating pairs against a separate baseline. The absolute times for the new build can differ across the two experiments. Elapsed time is the median across all three operations. Lower is better in every row.

| Metric                       |   84a0fe4 |       New |  Change |   a4c3d47 |       New |  Change |
| ---------------------------- | --------: | --------: | ------: | --------: | --------: | ------: |
| Market buy CPU µs            |     22.33 |     23.44 |  +4.99% |     20.01 |     22.75 | +13.71% |
| Limit sell CPU µs            |     23.23 |     20.84 | -10.28% |     18.42 |     22.59 | +22.66% |
| Cancel CPU µs                |     20.38 |     20.23 |  -0.73% |     14.30 |     19.76 | +38.16% |
| Elapsed time µs              |     20.00 |     20.00 |  +0.00% |     16.25 |     20.00 | +23.08% |
| Sampled peak bytes           | 6,975,192 | 6,337,516 |  -9.14% | 4,289,774 | 6,315,464 | +47.22% |
| Retained JS bytes            |   642,336 |   644,976 |  +0.41% | 1,238,654 |   645,994 | -47.85% |
| JS and backing storage bytes |   772,423 |   775,386 |  +0.38% | 1,328,714 |   776,404 | -41.57% |

Compared with the immediately preceding build, elapsed time was unchanged and sampled peak heap fell 9.14%. Market buys used 4.99% more CPU, while limit sells used 10.28% less. Compared with the earlier fast build, elapsed time increased 23.08% and sampled peak heap rose 47.22%. Each pair uses a fresh page and 15 blocks of 200 calls per operation. CPU and elapsed medians omit the first block of each operation. A tie counts as zero wins for that pair.

## Browser download size

The columns show minified, gzip and Brotli bytes using esbuild 0.28.2. The two factories use the imports from the competition benchmark.

| Entry           |                      v0.2.3 |                     84a0fe4 |                     bed50e4 |     Change from v0.2.3 |
| --------------- | --------------------------: | --------------------------: | --------------------------: | ---------------------: |
| Binance         |    96,444 / 37,100 / 33,324 |    89,667 / 36,866 / 33,149 |    89,864 / 36,944 / 33,215 |   -6,580 / -156 / -109 |
| Binance and OKX |   110,412 / 42,262 / 37,924 |   103,695 / 42,177 / 37,861 |   103,894 / 42,248 / 37,901 |     -6,518 / -14 / -23 |
| Full prices     |   169,698 / 60,704 / 52,828 |   160,685 / 59,579 / 51,940 |   160,691 / 59,602 / 51,924 | -9,007 / -1,102 / -904 |
| Full trading    | 399,734 / 146,712 / 121,922 | 390,810 / 145,942 / 121,892 | 390,744 / 145,917 / 121,717 |   -8,990 / -795 / -205 |
| All exports     | 401,947 / 147,651 / 122,532 | 395,438 / 147,882 / 123,378 | 395,370 / 147,876 / 123,264 |   -6,577 / +225 / +732 |

The Binance factory used 235 fewer gzip bytes than binance-api-node. The latter used 1,511 fewer Brotli bytes. Full prices and full trading both shrank from v0.2.3 in every measure. The optional all-exports comparison exceeded v0.2.3 by 225 gzip and 732 Brotli bytes.

205 of 210 builds across 21 adapters, two usage patterns and five bundlers shrank in every measure versus v0.2.3. The other cases are listed below. Changes are in bytes.

| Page           | Builder | Minified | gzip | Brotli |
| -------------- | ------- | -------: | ---: | -----: |
| binance        | vite    |   -6,328 |  -27 |   +150 |
| binance        | webpack |   -6,390 | +119 |   +167 |
| binanceFutures | vite    |   -6,610 | -230 |    +17 |
| binanceFutures | webpack |   -6,649 |  -94 |    +36 |
| krakenFutures  | webpack |   -6,691 | -271 |     +4 |

The npm archive was 174,248 bytes against 124,401 for binance-api-node. The 509,097-byte unpacked package was the smallest tested. These npm sizes exclude dependencies.

The previous branch shrank 206 of the 210 pages in every measure. Crypto.com with webpack moved under all three limits. Binance Futures rose above the Brotli limit on Vite and webpack. The single Binance factory grew by 78 gzip bytes and 66 Brotli bytes versus the previous branch. Full trading shrank by 25 gzip and 175 Brotli bytes. Full prices grew by 23 gzip bytes and shrank by 16 Brotli bytes.

## Correctness and scope

In separate codec measurements, a representative Hyperliquid order took 19.96 µs to pack before and 12.11 µs now. A nested MEXC frame took 2.39 µs to decode before and 1.03 µs now. These are isolated samples on a shared machine and do not enter the 19 CPU comparisons.

The browser signer clears each request array before returning it for reuse. Concurrent or re-entrant requests keep independent bytes. A UTF-8 message that does not fit is encoded again in full. MessagePack writes integer widths directly, and the MEXC Protocol Buffers decoder avoids temporary views for each byte. The differential checks compare against the previous branch for 16,000 generated frames and 3,000 seeded integers plus width boundaries and nested messages.

All 1,775 source tests passed, and the same 1,775 tests passed against an installed package. The separate Node signer run passed 647 order tests across 17 files. All 12 benchmark tests passed. The 29 typed entry points, 164 symbols and 184 reachable declarations matched the prior branch. The signing comparison matched 28,672 Binance Spot and Futures requests per configuration on Node 22, Node 24 and the browser signing condition. The Node, Bun and Deno platform probes agreed. The package checks and TypeScript 5, 6 and 7 consumer checks passed. The extended size check against v0.2.3 failed only for all exports.

The initial prototype allowed a synchronous Web Crypto wrapper to re-enter signing and change the outer message. A new test reproduced that problem. This build keeps each borrowed message private until the signature settles. The earlier prototype was excluded from all reported panels.

The [competition benchmark](benchmark.md) resolved CCXT 4.6.0, binance 3.9.0, @binance/spot 35.0.3 and binance-api-node 0.13.11. This run used Node 24.22.3, Bun 1.5.0 and headless Chromium 156 on shared Linux x64. All trading operations used offline fixtures. These results cover client overhead only. They cannot establish exchange execution time, live connectivity or leadership across all TypeScript libraries and markets.
