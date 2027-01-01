# Browser cancellation performance

**Browser cancellation improved. The Node latency result varied between runs.** In paired Chromium tests, cancellations took 15.60% less time than `a4c3d47` and 13.00% less than the previous branch head, `fbbbafa`. The branch also retained 2.41% less JavaScript heap in Chromium and used 3.42% less peak RSS in Node than binance-api-node.

The full Node run passed 63/64 combinations. Cancellation dispatch at p99 in launches 4, 2 and 12 took 57.046 µs against 61.917 µs for binance-api-node, a 7.87% lead. To meet the target the candidate needed 55.725 µs or less. All 1,151 other comparisons passed. Two independent 12-launch confirmations scored 64/64 and 64/64. The smallest lead across both confirmations was 14.34%. The connector won all 19 comparable CPU workloads. The weekly score still fails on the first latency run and the compressed npm archive. No scoring threshold changed.

**Recommendation.** Keep the cancellation change on the branch. Hold a claim of a consistent 10% lead until the complete benchmark also passes the latency target on a dedicated runner.

We tested `bc99fcf` on a shared Linux x64 host with Node 24.22.3, Bun 1.5.0 and npm 11.19.1. Both the candidate and the published v0.2.3 baseline report 0.2.3. The measured candidate archive has SHA-256 `04c063e34290a71c9a164190f4cd479dfab847bee0588b8432d15bde74c8297d`. The competition included CCXT 4.6.0, binance 3.9.0 with default and Node HMAC signing, @binance/spot 35.0.3 and binance-api-node 0.13.11.

## What changed

The core now reads signed, single-page replies as soon as it has checked for refusals. This saves one promise and one callback per order. Paged requests still collect all pages before calling the reader. Shared public requests still run each caller's reader. Retries sign again and interpret the successful reply once.

The portable signer converts a short digest to hex before releasing its working buffer. Binary callers still receive their own copy. Nested and longer requests use the streaming signer. Tests cover clearing the digest even when conversion throws. The existing `@noble/hashes` 2.5.1 pin remains in place. Binance builds the synchronous signed URL without an extra callback.

## Browser cancellations

The [previous review](benchmark-browser-memory.md) found a 0.250 µs cancellation slowdown against `a4c3d47`. We tested against that same build and the immediate predecessor separately. The installed browser bundle matched the candidate used by the browser tests byte for byte. Each row compares medians within its own run. Lower values are better.

| Reference and run | Candidate µs | Reference µs |  Change | Pairs won | Tied | CPU change |
| ----------------- | -----------: | -----------: | ------: | --------: | ---: | ---------: |
| a4c3d47, first    |       14.500 |       16.000 |  -9.38% |      7/12 |    0 |    -13.03% |
| a4c3d47, repeat   |       10.250 |       12.750 | -19.61% |     12/12 |    0 |    -21.64% |
| a4c3d47, both     |       11.500 |       13.625 | -15.60% |     19/24 |    0 |    -16.42% |
| fbbbafa, first    |       10.500 |       11.875 | -11.58% |       6/6 |    0 |     -7.26% |
| fbbbafa, repeat   |       11.625 |       13.250 | -12.26% |       6/6 |    0 |    -17.44% |
| fbbbafa, both     |       10.875 |       12.500 | -13.00% |     12/12 |    0 |    -15.23% |

The next table pools page medians across both runs for each reference. The final column takes the percentage change within each pair first, then the median of those changes. The two calculations can disagree when host load varies.

| Reference |  Operation | Candidate µs | Reference µs |  Change | Pairs won | Tied | Paired change |
| --------- | ---------: | -----------: | -----------: | ------: | --------: | ---: | ------------: |
| a4c3d47   | Market buy |       15.750 |       19.750 | -20.25% |     22/24 |    0 |       -18.68% |
| a4c3d47   | Limit sell |       14.375 |       20.625 | -30.30% |     22/24 |    0 |       -24.79% |
| a4c3d47   |     Cancel |       11.500 |       13.625 | -15.60% |     19/24 |    0 |        -7.67% |
| a4c3d47   |        All |       14.000 |       18.500 | -24.32% |     24/24 |    0 |       -21.64% |
| fbbbafa   | Market buy |       15.250 |       16.375 |  -6.87% |      7/12 |    2 |        -8.56% |
| fbbbafa   | Limit sell |       13.875 |       14.375 |  -3.48% |      8/12 |    1 |        -4.57% |
| fbbbafa   |     Cancel |       10.875 |       12.500 | -13.00% |     12/12 |    0 |       -16.19% |
| fbbbafa   |        All |       13.750 |       14.500 |  -5.17% |      9/12 |    1 |        -6.67% |

### Chromium CPU per operation

| Reference |  Operation | Candidate µs | Reference µs |  Change | Pairs won | Tied | Paired change |
| --------- | ---------: | -----------: | -----------: | ------: | --------: | ---: | ------------: |
| a4c3d47   | Market buy |       21.931 |       26.075 | -15.89% |     21/24 |    0 |       -16.12% |
| a4c3d47   | Limit sell |       20.547 |       24.742 | -16.95% |     21/24 |    0 |       -12.62% |
| a4c3d47   |     Cancel |       16.869 |       20.183 | -16.42% |     18/24 |    0 |       -15.98% |
| a4c3d47   |        All |       19.587 |       22.863 | -14.32% |     21/24 |    0 |       -14.92% |
| fbbbafa   | Market buy |       21.911 |       20.409 |  +7.36% |      7/12 |    0 |        -2.83% |
| fbbbafa   | Limit sell |       19.705 |       20.496 |  -3.86% |      8/12 |    0 |        -6.82% |
| fbbbafa   |     Cancel |       15.764 |       18.596 | -15.23% |     11/12 |    0 |       -14.38% |
| fbbbafa   |        All |       18.874 |       19.939 |  -5.34% |     10/12 |    0 |        -3.71% |

Against the previous branch build, cancellation elapsed time improved in all 12 pairs and CPU time improved in 11. Market buys finished 6.87% sooner, though their median CPU time rose 7.36%. Seven of the 12 pairs used less CPU for market buys. The median within-pair change was a 2.83% reduction. The browser CPU measurements are separate from the 19 Node workloads.

### Against binance-api-node

| Measure                        | Candidate | binance-api-node |  Change | Pairs won | Tied |
| ------------------------------ | --------: | ---------------: | ------: | --------: | ---: |
| Retained JS, bytes             |   640,386 |          656,216 |  -2.41% |       6/6 |    0 |
| JS plus backing storage, bytes |   772,859 |          794,309 |  -2.70% |       6/6 |    0 |
| Sampled peak JS, bytes         | 3,361,888 |        9,537,698 | -64.75% |       6/6 |    0 |
| All calls, µs                  |    12.875 |           58.375 | -77.94% |       6/6 |    0 |
| Market buy, µs                 |    14.125 |           57.125 | -75.27% |       6/6 |    0 |
| Limit sell, µs                 |    14.250 |           64.125 | -77.78% |       6/6 |    0 |
| Cancel, µs                     |    11.125 |           54.250 | -79.49% |       6/6 |    0 |
| Market buy CPU, µs             |    19.306 |           58.456 | -66.97% |       6/6 |    0 |
| Limit sell CPU, µs             |    18.578 |           65.285 | -71.54% |       6/6 |    0 |
| Cancel CPU, µs                 |    15.457 |           54.171 | -71.47% |       6/6 |    0 |

Each fresh page used Chromium 156.0.8078.79 and made 9,000 offline Binance Spot requests. The starting client alternated between pairs. The three operations rotated through 15 rounds of 200 calls each. We checked order fields and signatures outside the timed blocks. Timings use the median per page after the first round, then the median across pages. Elapsed time uses `performance.now()`. CPU time uses DevTools main-thread ticks and includes the call into the page.

Retained heap measures growth from before importing the client to after the last request, with the account open. Both readings follow two forced collections. Backing storage is counted separately. Sampling can miss peaks within a block. These figures exclude the rest of the browser process. The fixture uses sequential client IDs within each block. Different IDs, late replies and active streams may change memory use.

We excluded 7 browser attempts, including the initial baseline check and attempts stopped early by the clock monitor, because the two elapsed clocks differed by at least 2 ms in 7 of 5,085 blocks. The evidence includes the failed logs. No individual blocks were removed from accepted runs. The first accepted comparison with `fbbbafa` and the second with `a4c3d47` used the default scheduler. The others used CPUs 3 and 4. Node measurements and checks on other cores overlapped parts of these tests. Small margins may change across machines.

## Signed orders on Node

Each run measured 777,600 Binance Spot calls across 12 launches. Dispatch ends at transport handoff. Completion includes processing the reply. Each combination selects one launch from each of three rotations and must beat the best rival by at least 10% at p50, p95 and p99 for both stages of all three operations. The 64 combinations overlap. The full run and first confirmation used CPUs 0 and 1. The second confirmation used the default scheduler. We used the same installed candidate and locked competitors throughout.

| Run            | Pooled | Groups | Combinations | Least lead | Launches |          Weakest test | Candidate µs | Rival µs |            Rival |
| -------------- | -----: | -----: | -----------: | ---------: | -------: | --------------------: | -----------: | -------: | ---------------: |
| Full           |  18/18 |    4/4 |        63/64 |     7.867% | 4, 2, 12 |   cancel dispatch p99 |       57.046 |   61.917 | binance-api-node |
| Confirmation 1 |  18/18 |    4/4 |        64/64 |    14.339% |  7, 5, 6 |   cancel dispatch p99 |       61.085 |    71.31 | binance-api-node |
| Confirmation 2 |  18/18 |    4/4 |        64/64 |    22.482% |  1, 2, 6 | cancel completion p99 |      106.108 |  136.882 | binance-api-node |

The full run had a 28.80% lead on pooled p99 cancellation dispatch. In the one combination that fell short, 112 of 10,800 candidate dispatches took more than 90% of the fastest rival’s p99. The limit was 108. In the two confirmations, the weakest combinations for this metric had 96 and 82 such calls. The median lead across the 64 combinations was 28.39%, 27.48% and 42.17%, respectively. These overlapping samples cannot establish a probability of passing a future run.

The table shows pooled times from the full run in microseconds. Each pair gives the candidate first and then the fastest rival.

| Order      |      Stage |             p50 |             p95 |              p99 |
| ---------- | ---------: | --------------: | --------------: | ---------------: |
| Market buy |   Dispatch |  6.124 / 14.569 | 14.584 / 42.924 | 68.889 / 132.051 |
| Market buy | Completion | 9.265 / 20.0295 |  25.289 / 62.19 |  97.49 / 187.371 |
| Limit sell |   Dispatch | 5.851 / 15.5375 | 12.273 / 36.936 | 62.817 / 123.243 |
| Limit sell | Completion |  8.301 / 20.913 | 18.355 / 51.659 | 85.935 / 162.128 |
| Cancel     |   Dispatch |  4.568 / 10.149 |  9.384 / 20.536 |  62.552 / 87.859 |
| Cancel     | Completion |  6.557 / 15.473 | 13.579 / 36.893 | 79.663 / 131.207 |

## CPU time per operation

These are median CPU microseconds per operation. The first 15 workloads compare with CCXT. The last four compare with the fastest Binance SDK after conversion to numbers. The lead compares the candidate with the fastest external client measured for equivalent output.

| Task                     |  v0.2.3 | Candidate | Best rival |  Rival µs |   Lead |
| ------------------------ | ------: | --------: | ---------: | --------: | -----: |
| OKX / ticker             |  11.381 |     7.757 |       CCXT |    23.523 | 67.02% |
| OKX / book               | 366.064 |   290.464 |       CCXT |   555.137 | 47.68% |
| OKX / candles            |  74.449 |    67.812 |       CCXT |   135.885 | 50.10% |
| OKX / trades             |  85.268 |    86.255 |       CCXT |   337.894 | 74.47% |
| OKX / market             |  26.644 |    11.285 |       CCXT |    34.521 | 67.31% |
| OKX / limit              |  31.470 |    10.462 |       CCXT |    38.475 | 72.81% |
| OKX / cancel             |  19.986 |     9.788 |       CCXT |    21.748 | 54.99% |
| Binance / ticker         |   8.988 |     6.169 |       CCXT |    17.964 | 65.66% |
| Binance / book           | 772.933 |   649.028 |       CCXT | 1,034.405 | 37.26% |
| Binance / candles        |  90.302 |    79.696 |       CCXT |   150.132 | 46.92% |
| Binance / trades         |  73.253 |    67.889 |       CCXT |   331.173 | 79.50% |
| Binance / market         |  36.075 |     9.937 |       CCXT |    53.972 | 81.59% |
| Binance / limit          |  26.432 |     8.640 |       CCXT |    51.483 | 83.22% |
| Binance / cancel         |  31.279 |     8.083 |       CCXT |    36.903 | 78.10% |
| OKX / stream             |   5.132 |     4.870 |       CCXT |    12.705 | 61.67% |
| Binance SDK / ticker     |   8.068 |     6.223 |    binance |    28.940 | 78.50% |
| Binance SDK / book57     |  44.920 |    39.751 |    binance |    85.720 | 53.63% |
| Binance SDK / book2000   | 659.047 |   482.383 |    binance |   525.104 |  8.14% |
| Binance SDK / candles300 | 398.938 |   310.824 |    binance |   343.757 |  9.58% |

The candidate used less CPU than v0.2.3 in 18 of 19 workloads. The only increase was on OKX trade history, up 1.16% from 85.268 to 86.255 µs. In the four informational comparisons against raw SDK strings, the SDK won 2 times. The SDK took 335.990 µs for the 2,000-level book and 224.667 µs for 300 candles. The connector converts those prices and volumes to numbers.

## Node memory

Each median covers five fresh processes per client. Each handled 9,000 signed requests. Retained memory includes heap and array buffers after collection. Peak RSS covers the whole process. All five candidate peaks were below the lowest peak observed for binance-api-node.

| Client                 | Retained bytes | Peak RSS in bytes |
| ---------------------- | -------------: | ----------------: |
| Candidate              |      1,231,568 |        61,939,712 |
| CCXT                   |     57,576,020 |       206,635,008 |
| binance                |      5,539,914 |       112,779,264 |
| binance with Node HMAC |      5,242,258 |       102,359,040 |
| @binance/spot          |      5,467,954 |        69,038,080 |
| binance-api-node       |      3,845,160 |        64,131,072 |

## Web and npm size

All 630 size checks passed across 210 builds with esbuild, Bun, Vite 7, Vite 8 and webpack. Of these measurements, 587 shrank. The largest increase was 1.65% on the webpack Binance page with Brotli, from 31,362 to 31,881 bytes. The cap applies separately to every page and encoding.

The following esbuild 0.28.2 bundles use trading factories and aggregate imports. The factory wrappers differ slightly from the individual site entries above. Each row gives bytes and the change from the same v0.2.3 build.

| Page            |         Minified |             gzip |           Brotli |
| --------------- | ---------------: | ---------------: | ---------------: |
| Binance         |  90,784 (-5.87%) |  37,577 (+1.29%) |  33,749 (+1.28%) |
| Binance and OKX | 104,353 (-5.49%) |  42,763 (+1.19%) |  38,374 (+1.19%) |
| All live prices | 160,873 (-5.20%) |  59,800 (-1.49%) |  52,138 (-1.31%) |
| Full trading    | 391,252 (-2.12%) | 146,432 (-0.19%) | 122,274 (+0.29%) |
| All exports     | 395,874 (-1.51%) | 148,383 (+0.50%) | 123,935 (+1.15%) |

The binance-api-node browser factory transfers fewer compressed bytes at 37,179 with gzip and 31,704 with Brotli. The candidate's npm archive measured 272,239 bytes against 124,401 for binance-api-node. Unpacked, the candidate was smallest among the measured clients at 822,228 bytes against 827,096 for binance-api-node. Package figures exclude dependencies.

## Compatibility and reproduction

- All 1,787 tests passed against both source and installed JavaScript. All 647 tests across the 17 exchange order files passed with the Node signer selected under Bun.
- Public signatures, exports and documentation matched `fbbbafa` across 29 typed entry points, 164 exported symbols and 185 nested declarations.
- Node 22, Node 24 and the browser build each matched 28,672 Spot and Futures request descriptions and signatures. The checks included 20,352 independent HMAC comparisons per path. Cross-runtime signing outputs matched in Node, Bun and Deno.
- Type checks, package lint, formatting, the TypeScript 5, 6 and 7 examples, 16 benchmark tests and three Chromium diagnostic tests passed.

Run the [weekly benchmark](benchmark.md) with `--browser`, then repeat the [signed order experiment](order-latency.md). Run `bun run bench:sites --max-growth-percent 2` against the published baseline. Follow the [paired Chromium instructions](../scripts/competition/chromium/README.md) using the saved bundles. Use six pairs against binance-api-node, two runs of six against `fbbbafa` and two runs of twelve against `a4c3d47`.

All checks used simulated transport or recorded replies. There were no live orders. These results measure the tested clients and local workloads. They cannot establish a worldwide speed ranking or predict exchange latency.
