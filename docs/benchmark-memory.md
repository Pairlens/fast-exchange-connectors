# Binance order history and memory review

**Hold the merge and the fastest-connector claim.** Commit `7717647` beat the fastest comparable rival on all 19 CPU workloads. In six Chromium pairs it retained 0.88% less JavaScript heap than binance-api-node at the median. The primary Node peak RSS was 2.39% higher. Browser calls took 25% longer than the previous branch build. The 10% latency lead and the size wins did not hold across every test. Across three panels, 3,455 of 3,456 individual latency checks passed.

## Signed order latency

Each panel used 12 fresh Node processes and 777,600 timed Binance Spot requests across six client configurations. Each of the 64 combinations selects one launch from each of three client order rotations. Combinations within a panel share data. The target is at most 90% of the fastest rival's time on all 18 comparisons. We kept every sample, including the first after each idle period.

| Panel    | Pooled | Combinations | Smallest lead | Weakest measurement   |
| -------- | -----: | -----------: | ------------: | --------------------- |
| Primary  |  18/18 |        63/64 |       9.9689% | Cancel handoff p99    |
| Repeat 1 |  18/18 |        64/64 |      20.9060% | Cancel completion p99 |
| Repeat 2 |  18/18 |        64/64 |      12.0980% | Market completion p99 |

In launches 10, 2 and 9 of the primary run, p99 cancellation handoff took 48.967 microseconds versus 54.389 for binance-api-node. The cutoff was 48.9501. This missed by 0.0169 microseconds. Of the 10,800 requests in this comparison, 109 exceeded the cutoff. At most 108 could do so. The small gap and variation across launches do not support a reliable 10% claim.

The primary panel’s pooled results follow in microseconds. Each cell gives the branch time followed by binance-api-node, the fastest rival on these rows. Handoff ends when the request reaches the simulated transport. Completion includes processing the reply.

| Order      |     p95 handoff |      p99 handoff |  p95 completion |    p99 completion |
| ---------- | --------------: | ---------------: | --------------: | ----------------: |
| Market buy | 13.826 / 38.325 | 72.017 / 114.684 | 23.408 / 56.064 | 102.683 / 151.082 |
| Limit sell | 12.947 / 38.691 | 71.863 / 124.992 | 20.535 / 55.167 |  94.308 / 159.427 |
| Cancel     |  9.420 / 19.303 |  66.575 / 97.668 | 13.853 / 37.164 |  84.742 / 124.793 |

## Memory

All figures are bytes. Each Node process or Chromium page made 9,000 signed requests with the client open. Each browser pair alternated which client went first. Each Node median in the main comparison covers five fresh processes. Local build and verification tasks ran during portions of the memory comparison.

| Median                                       |     Branch | binance-api-node | Branch change |
| -------------------------------------------- | ---------: | ---------------: | ------------: |
| Chromium retained JS heap                    |    645,824 |          651,548 |        -0.88% |
| Chromium heap plus backing storage, retained |    775,911 |          789,641 |        -1.74% |
| Chromium sampled peak JS heap                |  6,973,194 |       10,357,822 |       -32.68% |
| Node retained heap and array buffers         |  1,522,008 |        3,862,720 |       -60.60% |
| Node peak RSS                                | 64,995,328 |       63,475,712 |        +2.39% |

The branch used less retained heap in all six Chromium pairs. Retained heap is the increase in V8 used bytes between two collections before import and two after trading. The next row also includes the change in backing storage, including typed arrays. Sampled peaks can miss short spikes. These measurements do not cover the browser process or every allocation made by Web Crypto. Node peak RSS covers the whole process.

In six additional pairs after the order runs, the branch used a median peak RSS of 65,792,000 bytes versus 63,266,816 for binance-api-node. It used less in 2 of six pairs. These samples are separate from the primary comparison.

### Where the savings come from

Binance Spot and Futures can store up to 5,000 pairs of increasing numeric IDs in a circular typed array. Each ID can have its own fixed prefix and a suffix of up to nine digits. Longer numbers and leading zeroes round-trip exactly. The array grows with the history and takes at most 40,000 bytes. Lookups use binary search and check the exact spelling before returning a match. Exchanges with other ID formats retain the map implementation.

The benchmark uses ordered counters. The first irregular reply, change of width or reuse can restore the two independent maps. This fallback preserves the original capacity and eviction rules. Mixed or out-of-order IDs can therefore lose the memory savings. In a separate history-only test with 15,000 pairs, the first reuse after an ordered run took 4.28 ms at the median across eight fresh processes. The original maps took 25.4 microseconds. A client that reuses IDs can encounter this one-time delay before dispatch.

Browser builds use non-extractable Web Crypto keys for Binance REST signatures when available. They fall back to the portable signer on failure. Socket login stays synchronous. Node, Bun and Deno retain their synchronous signing paths. The implementation separates infrequent market searches, trigger validation and recovery after a failed cancellation from the common order path.

In four separate pairs against the previous branch build, Chromium retained JS heap was 48.16% lower and sampled peak heap was 60.83% higher. Median elapsed time per call across warm blocks rose 25%, from 20 to 25 microseconds. Browser main-thread CPU increased by 35.91% for market buys, 26.12% for limit sells and 48.05% for cancellations. These measurements cover the full client, so they cannot isolate the cost of Web Crypto.

## CPU

The branch beat both v0.2.3 and the fastest equivalent client on all 19 median calling-thread CPU comparisons. These cover Binance and OKX. The smallest margin was 3.23% on a 2,000-level numeric book. OKX stream updates took 5.081 microseconds, down from 5.226 on v0.2.3. When clients may return raw values instead of numbers, the Binance SDK was faster on the large book and 300 candles.

The following supplemental trials compare directly with binance-api-node. Values are median microseconds of calling-thread CPU per operation. The Node tests measured 43,200 requests per client per operation across six launches. Chromium uses main-thread CPU and excludes work done on other threads. The branch won every launch and every page pair for all three operations.

| Operation  | Node branch | Node rival | Chromium branch | Chromium rival |
| ---------- | ----------: | ---------: | --------------: | -------------: |
| Market buy |      15.316 |     29.992 |          32.030 |         58.505 |
| Limit sell |      12.976 |     29.689 |          26.123 |         63.694 |
| Cancel     |       9.483 |     22.534 |          25.898 |         47.383 |

## Browser and package sizes

The three figures are minified, gzip and Brotli bytes using esbuild 0.28.2. The [previous branch measurement](benchmark-web.md) used the same browser factory imports.

| Entry           |                      v0.2.3 |             Previous branch |                     7717647 |
| --------------- | --------------------------: | --------------------------: | --------------------------: |
| Binance         |    96,444 / 37,100 / 33,324 |    88,339 / 36,260 / 32,618 |    89,667 / 36,866 / 33,149 |
| Binance and OKX |   110,412 / 42,262 / 37,924 |   101,921 / 41,403 / 37,159 |   103,695 / 42,177 / 37,861 |
| Full prices     |   169,698 / 60,704 / 52,828 |   160,621 / 59,566 / 51,903 |   160,685 / 59,579 / 51,940 |
| Full trading    | 399,734 / 146,712 / 121,922 | 389,079 / 145,206 / 121,057 | 390,810 / 145,942 / 121,892 |
| All exports     | 401,947 / 147,651 / 122,532 | 393,707 / 147,153 / 122,509 | 395,438 / 147,882 / 123,378 |

The Binance factory retained its gzip lead over binance-api-node (37,179 bytes), which remained smaller with Brotli (31,704). The two-exchange factory used 77.74% less gzip than CCXT (189,454 bytes). All seven factory bundles reproduced byte for byte from the saved locks.

The extended smoke check against v0.2.3 failed on the all-exports bundle by 231 gzip bytes and 846 Brotli bytes. Across 21 adapters, two usage patterns and five bundlers, 206 of 210 builds shrank in every measure. Binance grew by 25 Brotli bytes with Vite and by 50 gzip and 171 Brotli bytes with webpack. The webpack builds of Crypto.com and Kraken Futures grew by 11 and 17 Brotli bytes respectively. All price pages stayed below v0.2.3.

The npm archive grew from 173,198 to 174,241 bytes. The 509,121-byte unpacked package was still the smallest tested. The single-exchange npm archive was 124,401 bytes.

## Verification and limits

The source and installed package each passed 1,769 tests. The Node signer passed 647 order tests across 17 files. The check against the previous branch covered 29 typed entry points, 164 symbols and 184 reachable declarations. The Binance comparison matched 28,672 Spot and Futures request descriptions and signatures per configuration on Node 22, Node 24 and the browser signing condition. The browser probes verified account signatures on simulated requests. These tests use no live funds, credentials or market orders. They cannot establish production connectivity, exchange processing times or speed across every exchange.

[Run or audit the competition benchmark](benchmark.md) with `bun run bench:competition --browser`. The benchmark resolves the latest releases at the start of a fresh run and records the locks. This run used CCXT 4.6.0, binance 3.9.0, @binance/spot 35.0.3 and binance-api-node 0.13.11. The host ran Node 24.22.3 and Bun 1.5.0 on shared Linux x64. The browser diagnostic used headless Chromium 156.0.8078.79 on CPU 3. Additional browser and Node CPU trials are separate from the weekly score.
