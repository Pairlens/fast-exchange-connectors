# Connector performance after the package changes

**Hold the merge under the requested targets.** Commit `04713d8` won all 19 comparable CPU workloads. The signed order panel passed all 18 pooled targets, but six of the 64 combinations missed the 10% lead. The npm archive was 45.01% larger and median peak RSS was 3.06% higher than binance-api-node. These results do not support a worldwide speed claim.

This is a full [weekly benchmark](benchmark.md) of installed clients using local replies and dummy credentials. The [previous run](benchmark-results.md) passed 18 of 19 CPU comparisons, 58 of 64 order combinations and two of four consecutive groups. The new run passed all four groups. Different runs on a shared host do not establish the effect of any single change.

## Signed Binance Spot orders

The candidate beat the best measured rival in all 1,152 comparisons of the primary run. Of those, 1,146 had a lead of at least 10%. The 64 combinations share the same twelve launches. They are not independent trials.

These are pooled times in microseconds across 43,200 timed calls per job and client. Each cell gives the candidate followed by binance-api-node, the fastest rival in every pooled row. Dispatch ends at the transport handoff. Completion includes reading and processing the simulated reply.

| Operation  | Stage      |              p50 |             p95 |               p99 |
| ---------- | ---------- | ---------------: | --------------: | ----------------: |
| Market buy | Dispatch   |   7.342 / 14.128 | 19.861 / 39.819 |  85.288 / 120.905 |
| Market buy | Completion |  11.011 / 19.591 | 35.251 / 59.206 | 117.548 / 152.306 |
| Limit sell | Dispatch   |  7.050 / 15.2275 | 15.346 / 30.723 |  73.898 / 103.037 |
| Limit sell | Completion | 10.6295 / 20.701 | 26.647 / 46.188 | 100.658 / 127.921 |
| Cancel     | Dispatch   |   4.732 / 10.032 |  8.956 / 17.784 |   56.996 / 84.218 |
| Cancel     | Completion |   6.789 / 15.407 | 12.950 / 33.986 |  74.402 / 111.040 |

The six misses were all completion p99. Five were market buys and one was a limit sell. In the weakest combination, launches 7, 2 and 3, market buys completed in 127.327 versus 132.552 microseconds. A 10% lead would require 119.2968 microseconds or less. The observed lead was 3.94%. The smallest pooled lead was 21.31% on limit sell completion p99.

Four exploratory variants tried to avoid some decimal work on fills. The results varied across order types. All four exceeded the v0.2.3 all-exports Brotli size. None were shipped. For the slowest 1% of market buy completions, the median share of elapsed time spent before dispatch was 86.7%. Improving fill conversion can only help the remaining part of that call.

A second panel tested sensitivity to host scheduling. It used the same locked installations, twelve fresh launches and the same schedule with all six clients restricted to CPU 4 on Linux. It passed 18 of 18 pooled targets and 24 of 64 combinations. In its weakest combination, market buy completion p99 was 14.19% slower than the fastest rival. The core was shared and some launches overlapped the memory and installed package checks. This separate diagnostic does not change the weekly result.

## CPU cost per call

The table gives median calling thread CPU time in microseconds. The release column is the published v0.2.3 corresponding to main at `b0d5018`. The final column is the percentage reduction in CPU time relative to the fastest competitor in that row. The first 15 rows compare with CCXT. The other four compare numeric output with the faster of binance and @binance/spot. The CPU test requires an outright win.

| Workload                 |  v0.2.3 | Candidate | Best rival |   Lead |
| ------------------------ | ------: | --------: | ---------: | -----: |
| OKX ticker               |   7.837 |     6.072 |     17.695 | 65.68% |
| OKX book                 | 320.965 |   267.866 |    464.033 | 42.27% |
| OKX candles              |  69.114 |    63.078 |    129.965 | 51.47% |
| OKX trades               |  86.155 |    81.231 |    323.800 | 74.91% |
| OKX market               |  24.599 |     9.543 |     31.709 | 69.91% |
| OKX limit                |  23.284 |     9.408 |     34.383 | 72.64% |
| OKX cancel               |  23.964 |     9.627 |     24.528 | 60.75% |
| Binance ticker           |   8.257 |     5.922 |     18.666 | 68.28% |
| Binance book             | 812.359 |   708.502 |   1129.788 | 37.29% |
| Binance candles          |  81.241 |    74.608 |    147.630 | 49.46% |
| Binance trades           |  75.551 |    70.630 |    339.173 | 79.18% |
| Binance market           |  31.097 |     9.219 |     46.652 | 80.24% |
| Binance limit            |  24.485 |     8.383 |     43.266 | 80.63% |
| Binance cancel           |  23.899 |     6.789 |     29.404 | 76.91% |
| OKX book stream          |   4.651 |     4.223 |     12.732 | 66.84% |
| Binance SDK ticker       |   7.411 |     5.655 |     27.788 | 79.65% |
| Binance SDK 57 levels    |  21.139 |    17.480 |     39.898 | 56.19% |
| Binance SDK 2,000 levels | 571.183 |   420.997 |    499.738 | 15.76% |
| Binance SDK 300 candles  | 287.115 |   222.043 |    245.689 |  9.62% |

The closest CPU result was 300 candles. The new scanner tests for separators inside candidate runs of 16 digits before it checks every digit. It still preserves long integer identifiers as text. Raw SDK responses that leave prices as strings cost less on two workloads. The fastest raw medians were 307.394 microseconds for 2,000 book levels and 173.686 for 300 candles.

## Package and memory

The comparison uses package bytes excluding dependencies. Both measurements of memory are medians over five fresh Node processes per client. Each process submitted 9,000 simulated requests. Peak RSS includes the process. A negative change means fewer bytes. The closest rival in all four rows was binance-api-node.

| Measure in bytes                |  Candidate | Closest rival |  Change |
| ------------------------------- | ---------: | ------------: | ------: |
| Compressed npm package          |    180,397 |       124,401 | +45.01% |
| Unpacked npm package            |    534,474 |       827,096 | -35.38% |
| Retained heap and array buffers |  2,663,872 |     3,866,016 | -31.10% |
| Peak RSS                        | 66,285,568 |    64,315,392 |  +3.06% |

The archive fell 19.0% from 222,634 bytes on the previous branch and 44.7% from 326,450 on main. Unpacked size fell 27.7% from 739,737 on the previous branch. The build shortens local names, preserves top-level bindings and removes comments attached only to imports. A separate KuCoin broker type keeps private account declarations out of the public type graph. No dependency or adapter was removed.

Winning compressed size would require cutting another 55,997 bytes. As a diagnostic, the JavaScript files alone, concatenated in tar order and compressed with gzip level 9 without tar headers, took 130,408 bytes. That already exceeds the entire competing archive, before the declarations, license and other package files. Dropping documentation alone cannot close this gap.

The branch retained 31.1% fewer bytes than the closest rival. Its median peak was 1,970,176 bytes higher. Peak RSS ranged from 61,370,368 to 70,729,728 bytes for the branch and from 63,111,168 to 65,024,000 bytes for the rival. The ranges overlap. The weekly check requires a strictly lower median on both memory measures. The memory processes overlapped with other local verification work.

## Browser sizes and verification

All 210 individual builds across 21 adapters, two usage patterns and five bundlers stayed below main for minified, gzip and Brotli sizes. Some grew relative to the previous branch, by up to 63 gzip bytes and 140 Brotli bytes. Combined esbuild bytes are listed as minified, gzip and Brotli. All exports have only 38 Brotli bytes of headroom against main.

| Combined page |                      v0.2.3 |             Previous branch |                   Candidate |
| ------------- | --------------------------: | --------------------------: | --------------------------: |
| Live prices   |   169,698 / 60,704 / 52,828 |   160,538 / 59,520 / 51,880 |   160,621 / 59,560 / 51,902 |
| Trading       | 399,734 / 146,712 / 121,922 | 389,019 / 145,183 / 121,045 | 389,098 / 145,233 / 121,087 |
| All exports   | 401,947 / 147,651 / 122,532 | 393,647 / 147,155 / 122,490 | 393,726 / 147,187 / 122,494 |

Both the source tree and the installed JavaScript passed 1,759 tests across 68 files. All 29 entry points and 164 exported symbols matched the previous branch, including public signatures and documentation. Six examples compiled with TypeScript 5, 6 and 7. Additional comparisons matched 7,478 complete requests, 20,352 independently checked HMAC outputs across two builds and 28,672 Binance Spot and Futures request descriptions and signatures.

The run used Node 24.22.3, Bun 1.5.0 and npm 11.19.1 on Linux x64. The resolved versions were CCXT 4.6.0, binance 3.9.0, @binance/spot 35.0.3, binance-api-node 0.13.11 and Axios 1.23.0. The installed CCXT module reported 4.5.99 internally. The archive and lock identify 4.6.0. These measurements cover local connector work. No orders went to a live exchange.
