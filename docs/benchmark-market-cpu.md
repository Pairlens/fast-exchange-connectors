# Market buy CPU and order latency

**Node order latency.** The full run and two confirmations scored 64/64, 47/64, 64/64 at a required 10% lead. Three subsequent runs without other benchmarks scored 64/64, 64/64, 64/64. The smallest lead in those three runs was 29.62%. The branch won 19/19 comparable CPU workloads. Against binance-api-node it used 67.94% less retained memory and 4.49% less peak RSS in Node.

**Chromium.** Median CPU time per market buy fell 8.45% against `fbbbafa` across 24 pairs and 2.64% against the previous branch head, `d71f27a`, across 12 pairs. Retained JavaScript heap was 1.04% smaller than that of binance-api-node. The largest increase on the web was 1.99% against the 2% budget.

**Recommendation.** Keep the change for review. The browser market buy regression reversed in the combined measurements and all three standalone latency runs cleared the 10% target. Five of six runs passed all 64 combinations. The first confirmation overlapped with browser tests and passed 47/64. Report the standalone results with their conditions. A general claim that every run will meet the target or that the library is the fastest worldwide would go beyond the evidence.

The full weekly benchmark passed every scored target except compressed npm package size. The 2% browser cap is a separate check. All 630 measurements passed, with three bytes to spare on the tightest build.

## Changes and checks

We tested commit `8482e69`. Both this build and the published reference report version 0.2.3. The tested npm archive has SHA-256 `0e1d39ce410c1d90fa9d813b937d7cb211f44f6385c3fa387bd8eac0883f3932`. The benchmark resolved CCXT 4.6.0, binance 3.9.0 with its default and Node HMAC signers, @binance/spot 35.0.3 and binance-api-node 0.13.11. The machine was a shared Linux x64 host with Node 24.22.3, Bun 1.5.0 and npm 11.19.1.

The connector checks the request budget before signing. An urgent order with a synchronous signature can reach the transport without an intervening promise. Queued requests still sign after admission. The signer may override the destination, headers and body. Failures still use the same retry, refusal and reconciliation paths. Binance Spot builds the fill and average price together and keeps exact decimal arithmetic.

The browser now schedules one timer for the next default deadline. Each request has its own abort signal. The connector removes it as soon as the reply body finishes or fails. The timer checks a monotonic clock and reschedules if it wakes early. One wakeup may remain scheduled for up to 15 seconds after a burst. Servers and custom timeouts still use individual timers.

An intermediate build, `c6c560f`, passed the 64 Node combinations and 19 CPU comparisons. Its Chromium heap exceeded binance-api-node by 2.31%. A snapshot comparison with the previous branch attributed 28,448 additional bytes to compiled code. Separating request admission from sending reduced that cost. We measured the final build from scratch. No intermediate scores enter the results below.

## Market buys in Chromium

The [previous review](benchmark-cancellation.md) measured a 7.36% increase in market buy CPU time against `fbbbafa`. A fresh six-pair check before these edits reproduced it at 21.103 versus 19.200 µs per call, up 9.91%. In the next table, a negative change means the candidate used less CPU. Each pair compares two fresh pages. The last column shows how many pairs the candidate won.

| Reference and run | Candidate µs | Reference µs |  Change | Pairs won |
| ----------------- | -----------: | -----------: | ------: | --------: |
| fbbbafa A         |       26.124 |       19.091 | +36.84% |       1/6 |
| fbbbafa B         |       22.116 |       27.674 | -20.08% |       5/6 |
| fbbbafa A and B   |       24.186 |       23.044 |  +4.96% |      6/12 |
| fbbbafa C         |       15.894 |       18.119 | -12.28% |       6/6 |
| fbbbafa D         |       16.605 |       20.430 | -18.72% |       5/6 |
| fbbbafa C and D   |       16.021 |       19.319 | -17.07% |     11/12 |
| fbbbafa all       |       17.863 |       19.511 |  -8.45% |     17/24 |
| d71f27a A         |       20.864 |       19.363 |  +7.75% |       3/6 |
| d71f27a B         |       17.051 |       19.802 | -13.89% |       5/6 |
| d71f27a both      |       19.019 |       19.535 |  -2.64% |      8/12 |

Runs A and B used CPUs 3 and 4. After the first six pairs varied widely, we added two more comparisons against `fbbbafa` on CPU 4 alone. These are runs C and D. We kept both schedules in the overall medians. The median of the changes calculated within each pair was -9.71% against `fbbbafa` and -19.73% against `d71f27a`. Taking medians before comparing can give a different result when one set of pages runs more slowly.

The two schedules tell different stories. With two CPUs, market buy CPU rose 4.96% overall. The first six pairs were slower by 36.84% and the second six were faster by 20.08%. On a single CPU the candidate used 17.07% less CPU overall and won 11 of 12 pairs. The reduction held across the combined sample. Individual runs on this shared host can still reverse the result.

### Alternating smaller batches

Host load varied enough that we also ran a diagnostic with the two versions closer together in time. We opened two independent browser contexts on CPU 3, brought the active page to the front and alternated which client went first on every block of 200 calls and every new pair. Both pages loaded before the first block. The next block started at least 220 ms after the second client started its previous block. We kept the same warmup, request checks, clocks and scoring. These results are separate from the page comparisons above.

CPU times show the candidate first, then the reference. Each is the median across 12 pages. The last three columns use the 168 matched pairs of market buy blocks for each reference. They give the median change across all blocks and separately when the candidate went first or second. Blocks on the same pages share runtime state.

| Reference |          CPU µs |  Change | Pages won | Blocks won | All blocks |   First |  Second |
| --------- | --------------: | ------: | --------: | ---------: | ---------: | ------: | ------: |
| fbbbafa   | 17.046 / 19.450 | -12.36% |     10/12 |    107/168 |    -10.59% |  -6.49% | -14.89% |
| d71f27a   | 16.758 / 19.442 | -13.81% |     10/12 |    108/168 |    -12.44% | -10.93% | -15.27% |

The reported reduction in market buy CPU held in both starting positions. Each client went first in 84 of the 168 blocks per reference. All 24 diagnostic pairs passed the clock checks.

We collected these measurements with a separate script. Commit `0836d0a` adds the same protocol as an optional `--interleave` flag to the Chromium check. It reproduced every saved score. The weekly scoring rules and shipped JavaScript are unchanged by this diagnostic.

### Full page results

The next table gives the candidate time first and the reference time second, in microseconds per operation. Each result pools all accepted pages for that reference.

| Reference |  Operation |      Elapsed µs |  Change |  Wins |          CPU µs |  Change |  Wins |
| --------- | ---------: | --------------: | ------: | ----: | --------------: | ------: | ----: |
| fbbbafa   | Market buy | 14.750 / 17.000 | -13.24% | 16/24 | 17.863 / 19.511 |  -8.45% | 17/24 |
| fbbbafa   | Limit sell | 13.875 / 16.000 | -13.28% | 17/24 | 18.250 / 19.391 |  -5.89% | 18/24 |
| fbbbafa   |     Cancel | 10.875 / 12.000 |  -9.38% | 20/24 | 13.620 / 16.109 | -15.45% | 20/24 |
| fbbbafa   |        All | 13.000 / 14.875 | -12.61% | 19/24 | 16.587 / 18.254 |  -9.13% | 20/24 |
| d71f27a   | Market buy | 13.375 / 14.125 |  -5.31% | 10/12 | 19.019 / 19.535 |  -2.64% |  8/12 |
| d71f27a   | Limit sell | 11.750 / 13.875 | -15.32% | 10/12 | 16.183 / 18.780 | -13.83% |  7/12 |
| d71f27a   |     Cancel | 10.000 / 10.500 |  -4.76% |  9/12 | 14.328 / 14.605 |  -1.90% |  8/12 |
| d71f27a   |        All | 11.750 / 12.750 |  -7.84% |  9/12 | 15.974 / 17.655 |  -9.52% |  9/12 |

### Against binance-api-node

| Measure                        | Candidate | binance-api-node |  Change | Pairs won | Tied |
| ------------------------------ | --------: | ---------------: | ------: | --------: | ---: |
| Retained JS, bytes             |   646,220 |          653,022 |  -1.04% |       6/6 |    0 |
| JS plus backing storage, bytes |   778,895 |          791,115 |  -1.54% |       6/6 |    0 |
| Sampled peak JS, bytes         | 4,079,244 |       10,280,988 | -60.32% |       6/6 |    0 |
| All calls, µs                  |    13.125 |           63.375 | -79.29% |       6/6 |    0 |
| Market buy, µs                 |    15.500 |           62.250 | -75.10% |       6/6 |    0 |
| Limit sell, µs                 |    14.875 |           71.250 | -79.12% |       6/6 |    0 |
| Cancel, µs                     |    10.625 |           59.000 | -81.99% |       6/6 |    0 |
| Market buy CPU, µs             |    19.301 |           62.601 | -69.17% |       6/6 |    0 |
| Limit sell CPU, µs             |    17.207 |           70.075 | -75.44% |       6/6 |    0 |
| Cancel CPU, µs                 |    15.581 |           60.870 | -74.40% |       6/6 |    0 |

Each Chromium 156.0.8078.79 page made 9,000 offline Binance Spot requests. Each operation had 15 blocks of 200 calls, with the three operations rotating and the starting client alternating. We checked signed requests outside the timed blocks. Timings use the median per page after the first round and then the median across pages. Elapsed time uses `performance.now()`. CPU uses DevTools main-thread ticks, including the cost of calling into the page.

Against the preceding branch build `d71f27a`, retained JavaScript increased from 641,796 to 647,890 bytes (+0.95%) and sampled peak JavaScript rose from 3,353,714 to 4,270,640 bytes (+27.34%). Against `fbbbafa`, these changes were +0.68% and +9.24%. The candidate still used less memory than binance-api-node in all six direct pairs.

Retained heap measures growth from before importing the client to after the final request with the account open. Both readings follow two forced collections. Backing storage is counted separately. Sampling can miss peaks within a block. These figures exclude the rest of the browser process. The fixture uses sequential client IDs. Different IDs, late replies and active streams may change memory use.

For the full page comparisons we excluded 5 attempts because the two clocks differed by at least 2 ms in 5 of their 945 recorded blocks. We kept the failed logs, including those stopped early. Every accepted comparison retained every block.

## Signed orders on Node

Each run measured 777,600 Binance Spot calls in 12 fresh launches. The six runs total 4,665,600 calls. Dispatch ends at transport handoff. Completion includes processing the reply. Each combination selects one launch from each of three rotations. It must take at least 10% less time than the fastest rival at p50, p95 and p99 for both stages of all three operations. The 64 combinations overlap. The full run and first confirmation used CPUs 0, 1 and 2. The second confirmation used the default scheduler. Some other measurements ran at the same time. After seeing a p99 market buy miss in the first confirmation, we scheduled three further runs on the same host with the default scheduler, waiting for other benchmarks to finish. These are labeled Solo. We had no control over other users of the underlying machine. All runs used the same installed package and locked competitors.

| Run            | Pooled | Groups | Combinations | Least lead | Launches |          Weakest test | Candidate µs | Rival µs |            Rival |
| -------------- | -----: | -----: | -----------: | ---------: | -------: | --------------------: | -----------: | -------: | ---------------: |
| Full           |  18/18 |    4/4 |        64/64 |    18.715% | 4, 11, 6 |  limit completion p99 |      167.436 |  205.987 | binance-api-node |
| Confirmation 1 |  18/18 |    2/4 |        47/64 |    -3.999% | 7, 8, 12 | market completion p99 |      264.618 |  254.442 | binance-api-node |
| Confirmation 2 |  18/18 |    4/4 |        64/64 |    11.255% |  1, 8, 6 |   cancel dispatch p99 |      124.231 |  139.986 | binance-api-node |
| Solo 1         |  18/18 |    4/4 |        64/64 |    32.876% |  4, 5, 6 | cancel completion p99 |       88.314 |  131.568 | binance-api-node |
| Solo 2         |  18/18 |    4/4 |        64/64 |    29.616% | 7, 2, 12 | cancel completion p99 |       84.956 |  120.703 | binance-api-node |
| Solo 3         |  18/18 |    4/4 |        64/64 |    32.848% |  1, 2, 9 | cancel completion p99 |        88.66 |  132.029 | binance-api-node |

The independent check in integer nanoseconds found 6,894 passes in 6,912 comparisons. The weakest p99 cancellation dispatch leads were 37.23%, 30.06%, 11.25%, 34.50%, 31.53%, 37.12%, in run order. The previous branch had a 7.87% lead in its weakest combination.

The first confirmation missed p99 market buy completion in 17 combinations. In four of those, binance-api-node finished sooner. Its largest advantage was in launches 7, 8 and 12. The candidate took 264.618 µs against 254.442 µs. Those same launches showed a 52.05% lead at p50 and 27.67% at p95. One combination also missed dispatch at p99, with a 7.59% lead. All 18 pooled targets passed in that confirmation. In the three standalone runs, the smallest leads on p99 market buy completion were 40.51%, 30.46% and 33.01%. The observed differences are consistent with sensitivity to shared host load. The measurements do not identify a single cause.

These overlapping measurements cannot establish the probability of passing a future run.

The table gives pooled times from the full run in microseconds. The candidate appears first, followed by the fastest rival.

| Order      |      Stage |             p50 |             p95 |               p99 |
| ---------- | ---------: | --------------: | --------------: | ----------------: |
| Market buy |   Dispatch |  6.238 / 14.786 | 24.389 / 62.836 | 107.572 / 187.876 |
| Market buy | Completion | 9.4575 / 20.293 | 41.073 / 94.128 | 147.998 / 237.689 |
| Limit sell |   Dispatch |  5.997 / 16.082 |  20.371 / 57.59 |  98.706 / 182.274 |
| Limit sell | Completion |  8.528 / 21.602 | 32.729 / 84.786 |  132.789 / 220.61 |
| Cancel     |   Dispatch |  4.622 / 10.336 | 10.247 / 25.758 |  67.462 / 117.769 |
| Cancel     | Completion | 6.6345 / 15.701 | 14.937 / 44.486 |  91.194 / 154.087 |

## CPU time per operation

These are median CPU microseconds per operation in Node. The first 15 workloads compare with CCXT. The last four compare with the fastest Binance SDK after conversion to numbers. The lead compares the candidate with the fastest external client measured for equivalent output.

| Task                     |  v0.2.3 | Candidate | Best rival |  Rival µs |   Lead |
| ------------------------ | ------: | --------: | ---------: | --------: | -----: |
| OKX / ticker             |  11.511 |     6.561 |       CCXT |    19.862 | 66.97% |
| OKX / book               | 343.006 |   273.726 |       CCXT |   537.936 | 49.12% |
| OKX / candles            |  84.972 |    74.814 |       CCXT |   156.138 | 52.08% |
| OKX / trades             |  85.498 |    88.891 |       CCXT |   328.723 | 72.96% |
| OKX / market             |  37.956 |    11.810 |       CCXT |    42.636 | 72.30% |
| OKX / limit              |  23.881 |    11.415 |       CCXT |    36.435 | 68.67% |
| OKX / cancel             |  28.210 |    10.864 |       CCXT |    23.798 | 54.35% |
| Binance / ticker         |   9.855 |     6.749 |       CCXT |    19.263 | 64.96% |
| Binance / book           | 880.332 |   855.819 |       CCXT | 1,212.945 | 29.44% |
| Binance / candles        |  82.254 |    70.844 |       CCXT |   141.272 | 49.85% |
| Binance / trades         |  75.541 |    69.116 |       CCXT |   355.529 | 80.56% |
| Binance / market         |  29.943 |     9.669 |       CCXT |    45.941 | 78.95% |
| Binance / limit          |  31.853 |     9.497 |       CCXT |    47.588 | 80.04% |
| Binance / cancel         |  25.253 |     7.461 |       CCXT |    32.688 | 77.18% |
| OKX / stream             |   5.337 |     4.761 |       CCXT |    13.658 | 65.14% |
| Binance SDK / ticker     |   7.899 |     6.526 |    binance |    30.152 | 78.35% |
| Binance SDK / book57     |  26.812 |    19.208 |    binance |    47.829 | 59.84% |
| Binance SDK / book2000   | 566.522 |   479.563 |    binance |   529.054 |  9.35% |
| Binance SDK / candles300 | 305.214 |   237.671 |    binance |   249.437 |  4.72% |

The candidate used less CPU than v0.2.3 in 18 of 19 workloads. CPU time increased on OKX / trades (+3.97%). In the four additional comparisons against raw SDK strings, the SDK won twice. Those calls omit the conversion of prices and volumes to numbers.

## Node memory

Each median covers five fresh processes per client. Each handled 9,000 signed requests. Retained memory includes heap and array buffers after collection. Peak RSS covers the whole process.

| Client                 | Retained bytes | Peak RSS in bytes |
| ---------------------- | -------------: | ----------------: |
| Candidate              |      1,233,512 |        61,104,128 |
| CCXT                   |     57,591,420 |       204,218,368 |
| binance                |      5,514,754 |       112,648,192 |
| binance with Node HMAC |      5,247,890 |       101,986,304 |
| @binance/spot          |      5,471,026 |        69,169,152 |
| binance-api-node       |      3,847,456 |        63,979,520 |

## Web and npm size

630 of 630 checks passed across 210 builds with esbuild, Bun, Vite 7, Vite 8 and webpack. Of these measurements, 549 shrank. The largest increase was 1.990% on the webpack Binance page with Brotli, from 31,362 to 31,986 bytes. The cap applies separately to every page and encoding.

The following esbuild 0.28.2 bundles use trading factories and aggregate imports. The factory wrappers differ slightly from the individual site entries above. Each row gives bytes and the change from the same v0.2.3 build.

| Page            |         Minified |             gzip |           Brotli |
| --------------- | ---------------: | ---------------: | ---------------: |
| Binance         |  90,986 (-5.66%) |  37,692 (+1.60%) |  33,859 (+1.61%) |
| Binance and OKX | 104,555 (-5.30%) |  42,847 (+1.38%) |  38,443 (+1.37%) |
| All live prices | 161,049 (-5.10%) |  59,891 (-1.34%) |  52,193 (-1.20%) |
| Full trading    | 391,457 (-2.07%) | 146,512 (-0.14%) | 122,445 (+0.43%) |
| All exports     | 396,058 (-1.47%) | 148,442 (+0.54%) | 123,986 (+1.19%) |

The binance-api-node browser factory transfers fewer compressed bytes at 37,179 with gzip and 31,704 with Brotli. The candidate's npm archive measured 271,162 bytes against 124,401 for binance-api-node. Unpacked, the candidate was smallest among the measured clients at 822,611 bytes against 827,096 for binance-api-node. Package figures exclude dependencies.

## Compatibility and reproduction

- All 1,788 tests passed against both source and installed JavaScript. All 647 tests across the 17 exchange order files passed with the Node signer selected under Bun.
- Public signatures, exports and documentation matched `d71f27a` across 29 typed entry points, 164 exported symbols and 185 nested declarations.
- Node 22, Node 24 and the browser build each matched 28,672 Spot and Futures request descriptions and signatures. The checks included 20,352 independent HMAC comparisons per path. Cross-runtime signing outputs matched in Node, Bun and Deno.
- An independent Chromium test held two accounts open and stalled one fetch and one reply body. The browser aborted them at their separate deadlines, ignored an early wakeup, preserved a completed request and restarted after the queue emptied. The suite also checks starting another request inside an abort listener.
- Type checks, package lint, formatting, the TypeScript 5, 6 and 7 examples, 16 benchmark tests and four Chromium diagnostic tests passed. Both browser modes passed fresh smoke checks.

Run the [weekly benchmark](benchmark.md) with `--browser`, then repeat the [signed order experiment](order-latency.md) five times. Run `bun run bench:sites --max-growth-percent 2` against the published baseline. Follow the [paired Chromium instructions](../scripts/competition/chromium/README.md) using the saved bundles. Use six pairs per run. Compare against binance-api-node once, `d71f27a` twice and `fbbbafa` four times. Use the same scheduling choices described above. For the shorter comparisons, add `--interleave` and run two more six-pair comparisons per branch reference, in the order `fbbbafa`, `d71f27a`, `d71f27a`, `fbbbafa`.

All checks used simulated transport or recorded replies. There were no live orders. These results measure the tested clients and local workloads. They cannot establish a worldwide speed ranking or predict exchange latency.
