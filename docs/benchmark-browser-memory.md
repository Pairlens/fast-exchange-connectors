# Browser memory and limit sell performance

**Ready for review under the 2% browser budget.** In Chromium, the connector retained 2.08% less JavaScript heap than binance-api-node. Limit sells took 21.08% less time than the earlier fast build across 24 pairs. Both 12-launch Node runs passed all 18 order targets in all 64 combinations. The narrowest lead was 11.76%. The connector won all 19 comparable CPU workloads and used 3.26% less peak RSS than binance-api-node.

**The weekly run still fails on npm archive size.** The connector also transfers more compressed bytes on the Binance-only page than binance-api-node. The results support a claim about these offline workloads and client versions. They cannot establish a worldwide speed ranking or predict live exchange latency.

We measured the packaged build of `cb3340f` on a shared Linux x64 host with Node 24.22.3, Bun 1.5.0 and npm 11.19.1. The published baseline was v0.2.3. The candidate also reports 0.2.3. Its npm archive has SHA-256 `e6c42e93691b326e5cf53080b6a3c13943919cab745e9645f977676efa82bd5a`. The clients resolved to CCXT 4.6.0, binance 3.9.0 with its default and Node HMAC signers, @binance/spot 35.0.3 and binance-api-node 0.13.11.

## Chromium

The [previous review](benchmark-budget.md) found a 12.53% retained heap deficit against binance-api-node and a 2.47% limit sell slowdown against `a4c3d47`. We repeated the two comparisons separately. The starting client alternated between pairs. Changes compare medians from the same experiment. Negative changes mean less memory or less time.

### Against binance-api-node

| Measure                        | Candidate | binance-api-node |  Change | Pairs won | Tied |
| ------------------------------ | --------: | ---------------: | ------: | --------: | ---: |
| Retained JS, bytes             |   643,492 |          657,154 |  -2.08% |       6/6 |    0 |
| JS plus backing storage, bytes |   775,888 |          795,247 |  -2.43% |       6/6 |    0 |
| Sampled peak JS, bytes         | 3,879,806 |       10,286,184 | -62.28% |       6/6 |    0 |
| All calls, µs                  |    21.375 |           65.750 | -67.49% |       6/6 |    0 |
| Market buy, µs                 |    23.625 |           68.500 | -65.51% |       6/6 |    0 |
| Limit sell, µs                 |    23.125 |           71.750 | -67.77% |       6/6 |    0 |
| Cancel, µs                     |    17.250 |           63.000 | -72.62% |       6/6 |    0 |
| Limit sell CPU, µs             |    25.669 |           67.521 | -61.98% |       6/6 |    0 |

### Against the earlier fast build

| Measure                        | Candidate |   a4c3d47 |  Change | Pairs won | Tied |
| ------------------------------ | --------: | --------: | ------: | --------: | ---: |
| Retained JS, bytes             |   643,454 | 1,244,256 | -48.29% |     12/12 |    0 |
| JS plus backing storage, bytes |   775,850 | 1,334,316 | -41.85% |     12/12 |    0 |
| Sampled peak JS, bytes         | 3,807,392 | 4,268,224 | -10.80% |     12/12 |    0 |
| All calls, µs                  |    17.500 |    20.875 | -16.17% |     10/12 |    0 |
| Market buy, µs                 |    20.250 |    23.375 | -13.37% |      8/12 |    0 |
| Limit sell, µs                 |    19.375 |    26.125 | -25.84% |     10/12 |    0 |
| Cancel, µs                     |    14.375 |    13.750 |  +4.55% |      6/12 |    2 |
| Limit sell CPU, µs             |    21.253 |    23.870 | -10.97% |     10/12 |    0 |

In the first 12 pairs, the candidate won 10 limit sell comparisons. Median cancellation time was 0.625 µs higher even though the candidate won six pairs and tied two. We repeated all three operations in another 12 pairs after the Node measurements finished.

### Repeat and combined browser timings

The reference here is still `a4c3d47`. Each combined median uses all 24 pages per build across both accepted runs. The last column takes the percentage change within each pair first, then the median of those percentages. It gives each pair the same weight when pages run at different speeds.

| Run      |        Job | Candidate µs | a4c3d47 µs |  Change | Pairs won | Tied | Paired change |
| -------- | ---------: | -----------: | ---------: | ------: | --------: | ---: | ------------: |
| Repeat   |        All |       14.000 |     15.250 |  -8.20% |      8/12 |    0 |        -8.29% |
| Repeat   | Market buy |       15.875 |     16.250 |  -2.31% |      7/12 |    0 |        -5.95% |
| Repeat   | Limit sell |       14.375 |     16.875 | -14.81% |     10/12 |    0 |       -10.84% |
| Repeat   |     Cancel |       11.250 |     10.875 |  +3.45% |      6/12 |    0 |        +4.20% |
| Combined |        All |       16.000 |     17.125 |  -6.57% |     18/24 |    0 |       -13.27% |
| Combined | Market buy |       17.000 |     19.250 | -11.69% |     15/24 |    0 |        -7.09% |
| Combined | Limit sell |       16.375 |     20.750 | -21.08% |     20/24 |    0 |       -17.97% |
| Combined |     Cancel |       12.375 |     12.125 |  +2.06% |     12/24 |    2 |        -1.02% |

The limit sell improvement held in both runs. Combined median CPU time per limit sell fell 13.71%. Cancellations took 0.250 µs longer by the combined medians. The paired change slightly favored the candidate. With 12 wins and two ties in 24 pairs, we would make no claim of faster cancellations than the earlier build.

### Browser method

Each fresh page used Chromium 156.0.8078.79 and made 9,000 signed Binance Spot requests with dummy credentials. We rotated the three operations through 15 rounds of 200 calls each. We checked order fields and signatures outside the timed blocks. Each time is a median across pages of per-page medians after the first round. Elapsed time uses `performance.now()` and CPU time uses DevTools main-thread ticks. The CPU measurement also includes calling into the page.

Retained heap measures growth from before importing the client to after the last request with the account open. Both readings follow two forced collections. Backing storage is counted separately. Sampling can miss peaks within a block. These figures exclude the rest of the browser process. The fixture uses sequential client IDs within each block. Different IDs, late replies and active streams may change memory use.

We excluded four attempts, including one stopped early, because the elapsed times from `Date.now()` and `performance.now()` disagreed by at least 2 ms in 7 of 2,790 blocks. We kept the failed logs and reran the same schedule with the same threshold. The first accepted comparisons used CPU 3. The second accepted run against the earlier build used the default scheduler. No blocks were removed from the accepted runs. Some checks overlapped on this shared host. Small margins may change across machines.

## Signed orders on Node

Each run measured 777,600 Binance Spot calls across 12 launches. Dispatch ends at transport handoff. Completion includes processing the reply. Each combination selects one launch from each of three rotations and must beat the best rival by at least 10% at p50, p95 and p99 for both stages of all three operations. The 64 combinations overlap. The pooled result and all four groups of three launches also had to pass. The weakest result in each run was against binance-api-node. The full run used two assigned cores. The confirmation used the default scheduler.

| Run          | Pooled | Groups | Combinations | Least lead | Launches |          Weakest test | Candidate µs | Rival µs |
| ------------ | -----: | -----: | -----------: | ---------: | -------: | --------------------: | -----------: | -------: |
| Full         |  18/18 |    4/4 |        64/64 |    20.894% | 4, 8, 12 | market completion p99 |      123.444 |  156.049 |
| Confirmation |  18/18 |    4/4 |        64/64 |    11.765% |  1, 5, 6 |   cancel dispatch p95 |       26.017 |   29.486 |

The full run had the following pooled results. The fastest rival was binance-api-node in every cell. Each pair of times gives the candidate first and then the rival in microseconds.

| Order      |      Stage |             p50 |             p95 |               p99 |
| ---------- | ---------: | --------------: | --------------: | ----------------: |
| Market buy |   Dispatch | 6.3355 / 15.424 | 18.566 / 54.647 |  90.346 / 163.825 |
| Market buy | Completion |  9.666 / 21.147 | 32.399 / 78.718 |  130.45 / 206.075 |
| Limit sell |   Dispatch |  6.003 / 16.006 |  14.915 / 42.07 |  76.682 / 133.561 |
| Limit sell | Completion |  8.567 / 21.577 | 23.521 / 59.382 | 108.552 / 170.304 |
| Cancel     |   Dispatch |  4.674 / 10.433 | 10.786 / 30.327 |  63.447 / 116.446 |
| Cancel     | Completion |  6.737 / 15.838 | 15.769 / 50.539 |  80.415 / 164.205 |

## CPU time per operation

These are median CPU microseconds per operation in the full run. Each lead compares the candidate with the fastest external client tested for equivalent output. The first 15 workloads compare with CCXT. The last four compare with the binance SDK after conversion to numbers.

| Task                     |  v0.2.3 | Candidate | Best rival | Rival µs |   Lead |
| ------------------------ | ------: | --------: | ---------: | -------: | -----: |
| OKX / ticker             |  18.892 |     7.470 |       CCXT |   18.288 | 59.15% |
| OKX / book               | 304.126 |   249.353 |       CCXT |  442.632 | 43.67% |
| OKX / candles            |  68.188 |    64.525 |       CCXT |  132.483 | 51.30% |
| OKX / trades             |  87.400 |    84.542 |       CCXT |  310.777 | 72.80% |
| OKX / market             |  25.681 |    11.162 |       CCXT |   31.221 | 64.25% |
| OKX / limit              |  32.741 |    10.067 |       CCXT |   32.654 | 69.17% |
| OKX / cancel             |  22.479 |    11.550 |       CCXT |   24.436 | 52.73% |
| Binance / ticker         |   9.443 |     6.421 |       CCXT |   18.641 | 65.55% |
| Binance / book           | 851.468 |   712.101 |       CCXT | 1040.252 | 31.55% |
| Binance / candles        |  81.414 |    75.770 |       CCXT |  147.580 | 48.66% |
| Binance / trades         |  80.823 |    91.222 |       CCXT |  419.230 | 78.24% |
| Binance / market         |  29.197 |     9.642 |       CCXT |   51.166 | 81.16% |
| Binance / limit          |  31.451 |    10.732 |       CCXT |   55.299 | 80.59% |
| Binance / cancel         |  21.895 |     7.003 |       CCXT |   30.854 | 77.30% |
| OKX / stream             |   5.912 |     4.926 |       CCXT |   16.634 | 70.39% |
| Binance SDK / ticker     |  10.402 |     6.882 |    binance |   45.626 | 84.92% |
| Binance SDK / book57     |  29.248 |    19.188 |    binance |   47.697 | 59.77% |
| Binance SDK / book2000   | 648.933 |   492.043 |    binance |  621.224 | 20.79% |
| Binance SDK / candles300 | 310.119 |   266.155 |    binance |  279.378 |  4.73% |

The candidate improved on v0.2.3 in 18 of 19 workloads. Binance trade history used 12.87% more CPU in the full run. A separate 12-round REST check reversed that result at 163.327 µs versus 175.632 µs for v0.2.3 and 770.673 µs for CCXT. The host load differed between runs. We cannot claim a consistent improvement over v0.2.3 on that workload.

With raw string replies, the binance SDK won two additional comparisons. It took 347.472 µs for the 2,000-level book and 190.969 µs for 300 candles. The connector converts these prices and volumes to numbers. The four raw reply checks are informational.

## Node memory

Each median covers five fresh processes per client, each handling 9,000 signed requests. Retained memory includes heap and array buffers after collection. Peak RSS covers the whole process. All five candidate peaks were below the smallest binance-api-node peak.

| Client                 | Retained bytes | Peak RSS in bytes |
| ---------------------- | -------------: | ----------------: |
| Candidate              |      1,232,000 |        61,829,120 |
| CCXT                   |     57,591,820 |       207,056,896 |
| binance                |      5,524,146 |       111,800,320 |
| binance with Node HMAC |      5,247,674 |       103,956,480 |
| @binance/spot          |      5,476,154 |        69,337,088 |
| binance-api-node       |      3,847,576 |        63,913,984 |

## Web and npm size

All 630 size checks passed across 210 builds with esbuild, Bun, Vite 7, Vite 8 and webpack. Of these measurements, 593 shrank. The largest increase was 1.76% for the webpack Binance trading page with Brotli, from 31,362 to 31,914 bytes. The cap applies separately to every page and encoding.

The following esbuild 0.28.2 bundles use trading factories and aggregate imports. The factory wrappers differ slightly from the individual site entries above. Each row gives bytes and the change from the same v0.2.3 build.

| Page            |         Minified |             gzip |           Brotli |
| --------------- | ---------------: | ---------------: | ---------------: |
| Binance         |  90,707 (-5.95%) |  37,521 (+1.13%) |  33,741 (+1.25%) |
| Binance and OKX | 104,292 (-5.54%) |  42,711 (+1.06%) |  38,371 (+1.18%) |
| All live prices | 160,812 (-5.24%) |  59,754 (-1.56%) |  52,103 (-1.37%) |
| Full trading    | 391,188 (-2.14%) | 146,364 (-0.24%) | 122,244 (+0.26%) |
| All exports     | 395,810 (-1.53%) | 148,320 (+0.45%) | 123,749 (+0.99%) |

The Binance-only factory for binance-api-node measured 137,958 minified bytes, 37,179 with gzip and 31,704 with Brotli. It transferred 342 fewer gzip bytes and 2,037 fewer Brotli bytes than the candidate. The Binance and OKX factory for CCXT measured 189,454 gzip bytes and 151,071 Brotli bytes.

The npm archive measured 271,302 bytes against 124,401 for binance-api-node. Unpacked, the candidate was smallest among the measured clients at 822,013 bytes against 827,096 for binance-api-node. Package figures exclude dependencies.

## Changes and compatibility

The core defers private order tracking and socket setup until needed. It also reduces temporary allocations in rate limiting, market lookup, request preparation and fill processing. The browser signer reuses cleared scratch space for short urgent requests. Long and nested requests use the streaming signer. Ordinary requests can still use Web Crypto. The Node build shares more code across entries.

The short path relies on the SHA-256 state layout and compression interface in `@noble/hashes` 2.5.1. The dependency is pinned. Review this path and repeat the boundary, re-entry and key lifecycle tests before upgrading. No new runtime dependency was added.

- All 1,783 tests passed against both the source and the installed package. All 647 tests across the 17 exchange order files passed with the Node signer selected under Bun.
- Public exports, signatures and documentation matched the previous branch across 29 typed entry points and 164 exported symbols. The internal socket changed from a class to a factory. All nine member types and access checks matched.
- Node 22, Node 24 and the browser build each matched 28,672 Spot and Futures request descriptions and signatures. The checks included 20,352 independent HMAC comparisons per path. Cross-runtime signing outputs matched in Node, Bun and Deno.
- Type checks, package lint, formatting, the TypeScript 5, 6 and 7 examples, 16 benchmark tests and three Chromium diagnostic tests passed.

## Reproduction

Use the [weekly benchmark](benchmark.md) with `--browser`, then repeat the [signed order experiment](order-latency.md). Run `bun run bench:sites --max-growth-percent 2` against the published baseline. Follow the [paired Chromium instructions](../scripts/competition/chromium/README.md) using the saved bundles. Use six pairs against binance-api-node and two runs of twelve against the Binance factory built from `a4c3d47`. The historical file had SHA-256 `49875f06587e97f705233921ec99ae24a7ed001a06be7525344914757fe5c94d`.

All checks used simulated transport or recorded replies. There were no live orders. The weekly score still applies its original thresholds. The additional browser checks leave that score unchanged.
