# Signed order repeatability and package size

**Hold the merge.** The 10% order lead did not hold across all three runs. The primary run passed 64 of 64 combinations, followed by 52 and 63 on two repeats. The candidate won all 19 comparable CPU workloads. It retained 40.41% less memory than binance-api-node and still peaked 3,616,768 bytes higher. Its compressed npm package still needs to lose 48,798 bytes to beat binance-api-node.

These results measure local TypeScript client work on one Linux x64 host. A simulated Binance Spot reply cannot establish which connector gets a live order filled first. Neither this test nor the set of libraries it covers supports a worldwide speed claim.

## What changed

Commit `1f76530` shortens private module names during the build while preserving exported names, class names and pure annotations for tree shaking. Binance now reuses the order ID character check and accounts for a caller's broker prefix separately. It still hashes the entire original ID when it does not fit. The public entry points, dependencies, order history and benchmark rules are unchanged from [the previous branch](benchmark-node.md).

The new ID check matched the previous package and an independent calculation on 16,665 inputs. In a separate Node 24 test of valid IDs, the median calling-thread time with a broker went from 342 to 144 nanoseconds per call. Without a broker, both versions took about 56 nanoseconds. Each median covers 16 alternating samples of one million calls. The signed order comparison has no broker configured. The broker optimization cannot explain the difference between order runs.

## Signed Binance Spot orders

The [weekly test](benchmark.md) and two separate confirmations each timed 777,600 operations. All three used the same installed code, dependency locks and six client configurations. Each ran 12 fresh processes without CPU affinity restrictions, with 43,200 timed calls per job per client in total. Each combination selects one launch from each of three starting rotations. The combinations overlap, so 64 successes do not represent 64 independent experiments. A lead of 10% requires a time at most 90% of the fastest rival's in that comparison.

| Run      | Pooled | Consecutive groups | Combinations | Targets across combinations | Smallest lead on          |   Lead |
| -------- | -----: | -----------------: | -----------: | --------------------------: | ------------------------- | -----: |
| Primary  |  18/18 |                4/4 |        64/64 |                 1,152/1,152 | Cancel dispatch p99       | 19.39% |
| Repeat 1 |  18/18 |                3/4 |        52/64 |                 1,138/1,152 | Market buy completion p99 | -0.81% |
| Repeat 2 |  18/18 |                4/4 |        63/64 |                 1,151/1,152 | Cancel dispatch p99       |  7.96% |

In launches 4, 5 and 9, cancel dispatch p99 took 50.881 versus 63.120 microseconds. That was the primary run's smallest lead. The candidate's market buy completion p99 led by 32.42% in the pooled primary run. Each cell below gives candidate / binance-api-node times in microseconds. The latter was the fastest pooled rival in all 18 cases. Dispatch ends when the transport gets the request. Completion includes processing the reply.

| Operation  | Stage      |             p50 |             p95 |              p99 |
| ---------- | ---------- | --------------: | --------------: | ---------------: |
| Market buy | Dispatch   |  6.531 / 14.012 | 12.785 / 35.964 | 59.208 / 101.007 |
| Market buy | Completion | 10.033 / 19.299 | 20.808 / 51.449 | 86.326 / 127.733 |
| Limit sell | Dispatch   |  6.464 / 15.166 | 12.230 / 31.154 |  58.762 / 98.989 |
| Limit sell | Completion |  9.912 / 20.474 | 20.359 / 46.099 | 82.974 / 121.817 |
| Cancel     | Dispatch   |   4.690 / 9.947 |  8.629 / 16.234 |  50.255 / 70.381 |
| Cancel     | Completion |  6.751 / 15.194 | 12.491 / 29.246 |  64.632 / 96.842 |

Repeat 1 had its smallest lead on market buy completion p99 in launches 4, 8, 9. It measured 139.811 versus 138.689 microseconds for binance-api-node, with a threshold of 124.8201. There were 14 misses, including 2 comparisons in which the candidate did not beat the rival. All 14 misses involved market buys and shared launch 4. Twelve were completions and two were dispatches. For the weakest completion comparison, 121 of 10,800 calls exceeded the limit of 124.8201 microseconds. The p99 requirement allows 108. The median share spent before dispatch among the slowest 108 completions was 77.3%. Of those 121 calls, 34 occurred in the second block of 300 market buys in launch 4. The calls are included in every score that uses this launch.

Repeat 2 had its smallest lead on cancel dispatch p99 in launches 7, 11, 3. It measured 58.242 versus 63.282 microseconds for binance-api-node, with a threshold of 56.9538. This was the only miss. In that combination, 112 dispatches exceeded the cutoff. Four more needed to fall within it.

In the primary run, 123 of the 432 slowest market buy completions were the first call of a 300-call block. For the slowest 1%, the median fraction of time spent before transport handoff was 79.6%. Warmup, pauses, runtime scheduling and garbage collection can affect p99. All timed calls counted.

An earlier two-client diagnostic under build load compared this implementation with the starting branch. Across 14,400 calls per job per version, completion p99 improved for limit sells and cancels, but worsened for market buys from 125.747 to 148.985 microseconds. That test used a different client mix. The competition figures above establish relative performance in those runs. They do not prove an absolute p99 improvement over the last commit.

## CPU per operation

These are medians of calling-thread CPU microseconds per call. The first 15 comparisons use CCXT. The other four compare numeric outputs with the faster of binance and @binance/spot for that job. The CPU goal is first place in each workload. The 10% requirement applies to signed order latency.

| Workload                 |  v0.2.3 | Candidate | Best rival |   Lead |
| ------------------------ | ------: | --------: | ---------: | -----: |
| OKX ticker               |  11.164 |     7.344 |     20.631 | 64.40% |
| OKX book                 | 669.872 |   551.177 |    989.025 | 44.27% |
| OKX candles              |  70.943 |    63.879 |    135.155 | 52.74% |
| OKX trades               |  83.319 |    77.694 |    306.561 | 74.66% |
| OKX market               |  25.167 |    10.478 |     31.757 | 67.01% |
| OKX limit                |  27.774 |    11.173 |     35.269 | 68.32% |
| OKX cancel               |  21.338 |     9.893 |     20.962 | 52.81% |
| Binance ticker           |   8.458 |     5.531 |     16.835 | 67.15% |
| Binance book             | 812.383 |   719.329 |   1138.886 | 36.84% |
| Binance candles          |  73.838 |    67.806 |    129.982 | 47.83% |
| Binance trades           |  70.839 |    63.698 |    317.976 | 79.97% |
| Binance market           |  27.202 |     8.462 |     41.701 | 79.71% |
| Binance limit            |  30.479 |     9.330 |     42.856 | 78.23% |
| Binance cancel           |  21.972 |     7.263 |     29.679 | 75.53% |
| OKX book stream          |   4.509 |     4.756 |     12.487 | 61.91% |
| Binance SDK ticker       |   7.118 |     5.230 |     25.718 | 79.67% |
| Binance SDK 57 levels    |  21.049 |    16.216 |     39.217 | 58.65% |
| Binance SDK 2,000 levels | 533.158 |   431.447 |    470.404 |  8.28% |
| Binance SDK 300 candles  | 281.088 |   219.416 |    241.929 |  9.31% |

Raw SDK responses can leave prices as strings. Their fastest times of 298.130 microseconds per 2,000-level book and 170.486 per 300 candles beat the candidate. They are reported separately because the resulting data differ.

The branch used less CPU than v0.2.3 on 18 of 19 workloads. OKX book updates used 5.47% more in the primary run. Four additional comparisons during other verification work measured changes of -14.83%, -7.50%, -11.09%, -7.50% relative to v0.2.3. All five beat CCXT. The results do not establish a consistent stream advantage over v0.2.3.

## Package and memory

The npm archive includes every adapter. binance-api-node covers Binance. These sizes exclude installed dependencies for both. The memory figures are medians from five fresh processes per client, each after 9,000 signed requests. Retained memory is the change in heap and array buffers after garbage collection with the client open. Peak RSS is the high water mark for the whole process.

| Measure in bytes                | Previous branch |  Candidate | binance-api-node | Change vs rival |
| ------------------------------- | --------------: | ---------: | ---------------: | --------------: |
| Compressed npm package          |         177,014 |    173,198 |          124,401 |         +39.23% |
| Unpacked npm package            |         522,347 |    506,695 |          827,096 |         -38.74% |
| Retained heap and array buffers |       2,307,952 |  2,303,672 |        3,865,832 |         -40.41% |
| Peak RSS                        |      67,510,272 | 66,932,736 |       63,315,968 |          +5.71% |

The primary memory run overlapped local build and compatibility checks. After both latency confirmations, six additional pairs of fresh processes alternated which client ran first. For peak RSS the candidate recorded 62,310,400 vs 62,437,376 bytes (-0.2% change), winning 3 of 6 pairs. For retained memory it recorded 2,300,000 vs 3,865,196 bytes (-40.49% change), winning 6 of 6 pairs. The weekly score uses the primary run alone.

Exploratory tests of 13 variants on the previous build included caching prepared signing keys and changing text encoding and JSON parsing. Neither key reuse experiment reduced median peak RSS. Shorter trials of the other variants did not show a reliable combination of memory and latency gains. They were excluded from the build.

The package shrank by 3,816 bytes from the previous branch and by 46.95% from v0.2.3. It needs a further 28.17% reduction to win. Concatenating just the 112 JavaScript files in archive order and applying gzip level 9 produced 127,429 bytes. Even that exceeds the rival's complete package. As a diagnostic, excluding all 64 exchange modules from the recompressed tar stream reduced it by 95,161 bytes. Closing the gap would require savings equal to about half that amount. No modules or declaration documentation were removed.

## Browser bundles

Each of 210 builds across 21 adapters, two usage patterns and five bundlers stayed below v0.2.3 in all three size measures. Some individual builds grew by up to 85 gzip or 215 Brotli bytes versus the previous branch. Combined esbuild bytes are shown as minified / gzip / Brotli.

| Page        |                      v0.2.3 |             Previous branch |                   Candidate |
| ----------- | --------------------------: | --------------------------: | --------------------------: |
| Live prices |   169,698 / 60,704 / 52,828 |   160,621 / 59,560 / 51,902 |   160,621 / 59,566 / 51,903 |
| Trading     | 399,734 / 146,712 / 121,922 | 389,110 / 145,243 / 121,129 | 389,079 / 145,206 / 121,057 |
| All exports | 401,947 / 147,651 / 122,532 | 393,738 / 147,173 / 122,491 | 393,707 / 147,153 / 122,509 |

A Binance trading factory built with esbuild 0.28.2 used 36,260 gzip bytes versus 37,179 for binance-api-node. Brotli favored binance-api-node, 31,704 versus 32,618 bytes. Its browser build excluded the Node-only https-proxy-agent. Both bundles signed one simulated market order correctly in isolated JavaScript contexts with web APIs.

## Where to focus

The most useful next latency profile would separate signing, request setup and response processing on the occasional slow market buy, without changing pacing or dropping slow calls. Check cancellation dispatch again in the same run. For memory, profile the peak during the full 9,000 requests. The retained heap already beats the rival. For distribution, the size of the JavaScript points to sharing more adapter implementation while keeping the venue-specific wire and error tests.

## Compatibility and reproduction

All 1,761 tests passed from both source and installed JavaScript. An extra 647 order tests across 17 exchanges passed with the Node signer selected under Bun. All 29 typed entry points, 164 public symbols and 184 reachable declarations matched the prior branch. The six examples compiled with TypeScript 5, 6 and 7. Node 22, Node 24, Bun and Deno produced identical outputs on signing samples.

Checks covered 7,478 complete requests, 20,352 independently verified HMAC outputs across two builds and 28,672 Binance Spot and Futures wire comparisons. All used fixtures or simulated responses. No live trading or account access was involved.

Follow the [replay instructions](benchmark.md) at the measured commit with the saved locks. The run used Node 24.22.3, Bun 1.5.0 and npm 11.19.1 on Linux x64. The resolved versions were CCXT 4.6.0, binance 3.9.0, @binance/spot 35.0.3, binance-api-node 0.13.11 and Axios 1.23.0. The installed CCXT module reported 4.5.99 internally. The archive and lock identify 4.6.0.
