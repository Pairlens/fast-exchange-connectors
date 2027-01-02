# Signed orders, CPU cost and package size with the Node signer

**Hold the merge under the requested targets.** Commit `61855f5` cleared 63 of 64 order combinations, compared with [58 of 64](benchmark-update.md) on the previous branch. It won 19 of 19 comparable CPU workloads and missed the peak memory target. A second unrestricted order run cleared only 49 of 64 combinations. The compressed npm package still needs to lose 52,614 bytes to rank first. The evidence does not support a worldwide speed claim.

## What changed

The installed package uses Node's built-in synchronous HMAC and hash functions on Node. That build kept no Node signing key between requests. The current branch reuses a native secret key for the same account and secret, and creates a new HMAC for every message. Browsers, Bun and Deno continue using noble. Both implementations share byte encoding and strict Base64 decoding. [Deployment notes](RELEASING.md#check-both-signing-implementations) cover the private module map, including a new mapping needed when serving raw browser modules with a handwritten import map.

Canonical positive amounts on decimal ticks now need one format check. Other amounts still go through exact arithmetic and validation. Moving stream and rounding types alongside their public uses let the build drop private declarations. The public entry points still expose all 17 exchanges.

## Signed Binance Spot orders

The [weekly benchmark](benchmark.md) recorded 777,600 paced calls across six clients. It passed 18/18 pooled targets and 4/4 consecutive groups. The 64 combinations draw one launch from each of three starting rotations and reuse the same twelve launches. They are not independent. In the primary run, the candidate was faster in 1,152 of 1,152 comparisons and led by at least 10% in 1,150.

Each cell below shows the candidate followed by binance-api-node, the fastest pooled rival. Times are in microseconds across 43,200 timed calls per job and client. Dispatch ends at the transport handoff. Completion includes reading and processing the simulated reply.

| Operation  | Stage      |             p50 |             p95 |              p99 |
| ---------- | ---------- | --------------: | --------------: | ---------------: |
| Market buy | Dispatch   |  6.677 / 14.144 | 13.183 / 29.254 |  58.941 / 87.395 |
| Market buy | Completion | 10.285 / 19.433 | 22.452 / 45.773 | 84.268 / 117.169 |
| Limit sell | Dispatch   |  6.582 / 15.349 | 11.327 / 28.014 |  52.885 / 93.984 |
| Limit sell | Completion | 10.172 / 20.706 | 18.348 / 42.771 | 76.592 / 118.548 |
| Cancel     | Dispatch   |  4.695 / 10.118 |  7.937 / 16.313 |  47.689 / 66.357 |
| Cancel     | Completion |  6.771 / 15.435 | 11.524 / 27.620 |  60.766 / 92.551 |

Market buy completion p99 led by 28.08% when pooled. The weakest lead across all 64 combinations was 2.45% for market buy completion p99 in launches 7, 2, 3. It measured 92.140 versus 94.451 microseconds with a limit of 85.0059.

Both misses came from launches 7, 2 and 3. Market buy dispatch p99 was 69.254 versus 75.254 microseconds, a 7.97% lead. To clear completion p99, 29 more of the 10,800 market buys in that combination needed to finish within 85.0059 microseconds. Among the slowest 108 completions, the median share of elapsed time spent before transport handoff was 79.4%.

### Repeatability

A first full run on `2be6547` passed 62/64 and 19/19 CPU comparisons. Pooled market buy completion p99 was 106.848 versus 146.539 microseconds. In that run, the two misses shared launches 4 and 11. The p99 rule allows at most 108 calls over the time limit in each set of 10,800. Those two combinations had 110 and 116 calls over the limit, with leads of 9.11% and 4.99%. Among the slowest 108 completions in each, the median share of elapsed time spent before dispatch was 77.5% and 79.9%.

Restricting all six clients to CPU 4 for a separate diagnostic with the first installation cleared 64/64. Its smallest lead was 10.48% on cancel dispatch p99. The core was shared and some launches overlapped memory and package checks. The score uses the unrestricted run of the corrected package. It has byte-identical JavaScript and declarations, moves the private module map into the root manifest for strict package validation and updates the README.

We ran one more unrestricted twelve-launch comparison on the corrected archive during the additional paired memory checks. It cleared 18/18 pooled targets and 49/64 combinations. In the weakest combination, market buy completion p99 was 133.025 versus 116.840 microseconds, or 13.85% slower. Of its 27 misses, 26 were market buys and one was a limit sell. Eight comparisons were slower than the best rival. These results rule out a consistent 10% lead. Each panel used the same six clients and the same timing and validation rules. We kept each panel separate.

## CPU cost

The numbers are median calling thread CPU time per operation, in microseconds. The release column is the installed v0.2.3 corresponding to main at `b0d5018`. Only the order latency gate requires a 10% lead. The CPU gate requires an outright win in each row. The candidate also used less CPU time than v0.2.3 in 18 of these 19 measurements.

| Workload                 |  v0.2.3 | Candidate | Best rival |   Lead |
| ------------------------ | ------: | --------: | ---------: | -----: |
| OKX ticker               |  12.770 |     9.737 |     27.641 | 64.77% |
| OKX book                 | 301.582 |   252.098 |    436.470 | 42.24% |
| OKX candles              |  69.311 |    64.970 |    130.253 | 50.12% |
| OKX trades               |  75.550 |    70.823 |    272.297 | 73.99% |
| OKX market               |  24.368 |    10.433 |     31.395 | 66.77% |
| OKX limit                |  26.662 |    10.490 |     33.544 | 68.73% |
| OKX cancel               |  23.642 |    10.094 |     21.392 | 52.81% |
| Binance ticker           |   7.717 |     5.568 |     17.233 | 67.69% |
| Binance book             | 783.186 |   675.740 |   1039.040 | 34.96% |
| Binance candles          |  75.248 |    66.500 |    127.476 | 47.83% |
| Binance trades           |  69.149 |    64.967 |    315.229 | 79.39% |
| Binance market           |  29.721 |     8.408 |     43.641 | 80.73% |
| Binance limit            |  32.513 |    10.073 |     46.533 | 78.35% |
| Binance cancel           |  27.203 |     7.361 |     29.513 | 75.06% |
| OKX book stream          |   4.674 |     4.892 |     12.830 | 61.87% |
| Binance SDK ticker       |   7.001 |     5.220 |     25.032 | 79.15% |
| Binance SDK 57 levels    |  21.543 |    16.723 |     39.755 | 57.93% |
| Binance SDK 2,000 levels | 533.250 |   441.456 |    469.688 |  6.01% |
| Binance SDK 300 candles  | 281.486 |   214.296 |    235.059 |  8.83% |

The first 15 rows compare with CCXT. The other four compare numeric output with the faster of binance and @binance/spot on each task. Raw SDK responses can leave prices as strings. Their fastest medians were 296.201 microseconds for 2,000 book levels and 164.775 for 300 candles. Raw results are reported separately.

### Book stream versus main

The OKX stream beat CCXT, but used 4.66% more CPU time per update than main in the primary run. In the first run it used 8.17% less. We repeated this workload in three fresh processes on the corrected package. Each process ran 18 rounds and checked 921 full book views per client as well as the timed timestamps and last book. All three repeats beat main by 6.70% to 9.48%. Across all 72 rounds of the primary run and these repeats, median CPU time was 4.403 microseconds versus 4.691 on main, a 6.14% reduction. A negative change means faster.

| Repeat | v0.2.3 | Candidate |   CCXT | Change vs main |
| ------ | -----: | --------: | -----: | -------------: |
| 1      |  4.651 |     4.223 | 12.050 |         -9.20% |
| 2      |  4.603 |     4.167 | 12.012 |         -9.48% |
| 3      |  4.783 |     4.462 | 12.361 |         -6.70% |

## Package and memory

Package bytes exclude dependencies. Memory figures are medians from five fresh processes per client running 9,000 simulated requests each. The retained figure covers heap and array buffers after garbage collection with the client still open. Peak RSS includes the process. The closest rival in each row was binance-api-node. A negative change means fewer bytes.

| Measure in bytes                | Previous branch |  Candidate | Closest rival | Change vs rival |
| ------------------------------- | --------------: | ---------: | ------------: | --------------: |
| Compressed npm package          |         180,397 |    177,014 |       124,401 |         +42.29% |
| Unpacked npm package            |         534,474 |    522,347 |       827,096 |         -36.85% |
| Retained heap and array buffers |       2,663,872 |  2,307,952 |     3,865,024 |         -40.29% |
| Peak RSS                        |      66,285,568 | 67,510,272 |    62,906,368 |          +7.32% |

The archive shrank 1.88% from the previous branch and 45.78% from main. Just its 112 JavaScript files concatenated in archive order and compressed at gzip level 9 took 130,762 bytes before any declarations, documentation or tar headers. That already exceeds the entire competing archive. The actual score uses the complete npm archives.

The first run recorded a peak of 65,925,120 bytes versus 62,930,944 for binance-api-node. Both weekly memory tests overlapped with other local verification work. Median peak RSS can vary between runs on a shared host.

After the full run we measured another 20 pairs of fresh processes, alternating which client ran first. Median peak RSS was 66,758,656 versus 63,377,408 bytes. The candidate won 6 of 20 pairs. This separate check does not change the weekly result.

## Browser bundles and compatibility

All 210 individual builds across 21 adapters, two usage patterns and five bundlers stayed below main for minified, gzip and Brotli sizes. All 105 price pages matched the previous branch. Some trading pages grew by up to 24 gzip bytes or 112 Brotli bytes. Combined esbuild bytes are listed as minified, gzip and Brotli.

| Combined page |                      v0.2.3 |             Previous branch |                   Candidate |
| ------------- | --------------------------: | --------------------------: | --------------------------: |
| Live prices   |   169,698 / 60,704 / 52,828 |   160,621 / 59,560 / 51,902 |   160,621 / 59,560 / 51,902 |
| Trading       | 399,734 / 146,712 / 121,922 | 389,098 / 145,233 / 121,087 | 389,110 / 145,243 / 121,129 |
| All exports   | 401,947 / 147,651 / 122,532 | 393,726 / 147,187 / 122,494 | 393,738 / 147,173 / 122,491 |

In a separate browser test, esbuild 0.28.2 produced a Binance trading client factory of 88,370 bytes for this package and 137,958 for binance-api-node. Gzip favored this package by 904 bytes (36,275 versus 37,179), while Brotli favored binance-api-node by 926 (32,630 versus 31,704). The rival's default import required Node built-ins through https-proxy-agent, so the browser build excluded that server-only dependency. We loaded both bundles in isolated JavaScript contexts with web APIs and verified the signed fields and reply for one simulated market buy each. Neither build enters the npm archive score.

The source and installed JavaScript each passed 1,760 tests across 68 files. All 29 entry points, 164 public symbols and 184 reachable declarations matched the previous branch, including signatures and documentation. Six examples compiled with TypeScript 5, 6 and 7. Additional comparisons matched 7,478 complete requests, 20,352 independently checked HMAC outputs across two builds and 28,672 Binance Spot and Futures request descriptions and signatures. These checks ran on Node 22 and 24 and with the portable browser signer. Example signed requests for Binance, OKX and Bybit matched across Node, Bun and Deno.

A second pass forced the Node signer in a test copy under Bun's Node crypto compatibility layer. All 647 order tests covering 17 exchanges passed. A separate comparison found identical results for 2,709,009 generated tick validation cases.

## What still needs work

- Profile market buy validation, signing and handoff across fresh processes. The weakest primary combination needs another 7.1341 microseconds off completion p99. Keep checking both dispatch and completion, including p95.
- Compare peak memory separately from retained objects. The measured peak gap is 4,603,904 bytes. Reducing the retained heap alone has not closed it.
- Reuse more code across adapters while keeping their wire formats and error handling exact. Winning packed size requires cutting 29.72% of the current archive. Moving bytes to another package would hide part of the install cost.

## Reproduction

Follow the [replay instructions](benchmark.md) at the measured commit with the saved lockfiles. The run used Node 24.22.3, Bun 1.5.0 and npm 11.19.1 on Linux x64. The resolved versions were CCXT 4.6.0, binance 3.9.0, @binance/spot 35.0.3, binance-api-node 0.13.11 and Axios 1.23.0. The CCXT module reported 4.5.99 internally. Its archive and lock identify 4.6.0. These measurements cover local connector work with simulated replies. No orders went to a live exchange.
