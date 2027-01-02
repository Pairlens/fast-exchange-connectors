# The first weekly comparison

**Hold the speed and size claims.** The installed package at `207e283` beat the fastest measured rival by at least 10% on all 18 pooled signed-order targets. Across the 64 balanced combinations, 58 passed all 18 targets, down from [64 in the earlier experiment](order-latency.md). The combinations overlap. These are separate observations on a shared host, so the change in pass count alone cannot identify a regression in the code.

## Where the library leads and where it trails

| Measure                  | Result                                                                                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Signed order latency     | 1,146 of 1,152 checks met the 10% margin. The candidate was faster in 1,151 checks.                                                                                            |
| Median CPU per operation | The candidate won all 15 comparisons against CCXT and three of the four normalized reads against the Binance SDKs.                                                             |
| npm archive              | The candidate ranked second at 222,634 bytes. The single-exchange binance-api-node archive took 124,401.                                                                       |
| Unpacked package         | The candidate ranked first at 739,737 bytes. The closest competitor took 827,096.                                                                                              |
| Retained memory          | The candidate retained 2,726,744 bytes after 9,000 requests, 29.4% less than the closest rival at 3,861,736. Median peak RSS was higher at 64,598,016 versus 63,344,640 bytes. |

The fastest rival for all pooled latency rows was binance-api-node. The pooled p99 results for market buys were 63.001 versus 92.654 microseconds at dispatch and 89.828 versus 117.874 at completion. Four combinations missed the 10% goal for cancel dispatch p99 and two for market buy completion p99. The worst cancel result was 56.772 versus 56.560 microseconds, 0.37% slower.

The specialist test for 300 numeric Binance candles took 242.00 versus 238.34 microseconds of calling-thread CPU. That was 1.5% slower, even though it used 16.3% less CPU than the published connector. The resolved-market ticker was 20.8% slower than the published connector in this run. Two follow-up launches on a single CPU core reversed both results. Across the three launches the medians for candles were 242.20 versus 247.35 microseconds for the fastest numeric competitor. The ticker took 6.31 versus 7.92 for the published connector. These checks show variability. They are excluded from the weekly verdict. A client returning raw strings also beat our numeric API on the large book and 300 candles.

## What changed since the preceding branch

Order handling now starts storing translations when the exchange first rewrites a client ID. Once a translation exists, all IDs still participate in replacement and eviction. Book and candle readers convert short unsigned decimal strings using exact integer arithmetic before the final division. Longer and signed values retain the standard conversion. The build groups adjacent declarations, keeps public types and preserves the annotations that let browsers omit unused accounts.

A separate paired burst test alternated `f32db3c` and the new build over four Node processes. Each build made 144,000 calls per operation. Median dispatch fell 6.2% for market buys and 6.3% for limit sells. Cancel dispatch p95 rose 18.7% and p99 rose 2.9%. Market buy completion p99 fell 3.6%. Earlier prototype trials had mixed tail results. This does not establish a general p99 improvement. A separate five-process test after 14,300 market buys reduced median retained memory from 5,477,752 to 5,003,672 bytes, down 8.7%.

The archive shrank by 3,372 bytes and the unpacked package by 42,852. The combined trading and live price bundles grew by 76 and 70 gzip bytes respectively from `f32db3c`. Both combined pages, the all-exports build and all 210 individual page builds stayed below v0.2.3 in minified, gzip and Brotli bytes. The smallest remaining margin is 42 Brotli bytes for all exports.

Both the source and installed archive passed 1,758 tests across 68 files. We checked 29 entry points, 21 adapters offline and six examples on TypeScript 5, 6 and 7. The weekly benchmark checks performance separately from these correctness tests.

## How to verify

[Run or audit the comparison](benchmark.md). The first run used Node 24.22.3, npm 11.19.1 and Bun 1.5.0 on Linux x64. The npm releases were CCXT 4.6.0, binance 3.9.0, @binance/spot 35.0.3, binance-api-node 0.13.11 and Axios 1.23.0. The published connector was v0.2.3. The archive was built from `207e283`. The expanded report and input checksums were generated with `234a8c4`, which changed no shipped files. The two scorers agreed on every outcome.

All requests were local simulations. No exchange accepted a live order. The results describe these clients, operations and host only.
