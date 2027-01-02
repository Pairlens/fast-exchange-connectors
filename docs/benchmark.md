# Reproduce the weekly benchmark

The [weekly run](https://github.com/Pairlens/fast-exchange-connectors/actions/workflows/benchmark.yml) compares the package built from a commit with the latest published clients. It tests local work with recorded and synthetic replies. It uses dummy credentials and sends no orders to an exchange.

See the [seven-client comparison and the Bybit and OKX results](benchmark-ygcc.md) for the latest measurements. Earlier reports cover [market buy CPU and order latency](benchmark-market-cpu.md), [browser cancellation](benchmark-cancellation.md) and [browser memory and limit sells](benchmark-browser-memory.md). The [paired Chromium checks](../scripts/competition/chromium/README.md) measure retained heap and signed order speed using the saved browser bundles.

See [the 2% browser budget and Node performance review](benchmark-budget.md), [the previous performance retest](benchmark-retest.md), [the previous latency and memory review](benchmark-memory.md), [browser size and CPU against binance-api-node](benchmark-web.md), [the previous comparison](benchmark-ids.md) and the [first full run](benchmark-results.md) for worked examples.

## Run it yourself

Use a clean checkout, Node 24, npm 11 and the Bun version in `package.json`. Run on an idle machine without credentials. Setup downloads packages from npm and disables their install scripts. The measurements still import and run third-party code.

```bash
bun install --frozen-lockfile
bun run bench:competition --browser
```

The runner prints the new directory under `competition-out/`. To choose a new directory use `--out path`. It refuses to overwrite a run. Use `--quick` to check the wiring in less time. Quick samples cannot earn a passing score.

The runner builds and packs this checkout. It installs the archive, the published connector, CCXT, the Binance SDKs, binance-api-node and @ygcc/ygcc in separate consumer projects. Each fresh run asks npm for the `latest` tag of each external client and Axios, saves exact versions, then uses `npm ci` with the resulting lockfiles. The measured clients come from those installations. The comparison libraries stay out of the shipped package. If a new version stops working with the harness, the run fails. It never silently substitutes an older version.

See [the separate Bybit and OKX spot experiment](../scripts/competition/venues/README.md) to compare signed orders with CCXT and YGCC on two additional venues. These results have their own rotation and do not enter the weekly Binance score.

### Browser builds

The weekly workflow uses `--browser`. This adds seven minified ESM bundles using a separate installation of esbuild 0.28.2. The runner compares a Binance trading factory and a Binance plus OKX pair using individual exchange imports. A client that supports only Binance appears only in the first comparison. Browser measurements use the clients installed for the Node tests and run afterward.

Each factory must sign a simulated spot market buy and read the reply. The runner checks the endpoint, side, quantity, order type, client order ID, credentials and HMAC. The probe runs in a Node VM with web APIs and a simulated transport. It omits Node crypto for CCXT and the Node proxy agent for binance-api-node. No client code is added to this package.

The browser table is informational. A broken build or invalid order fails the run. The existing npm size and timing thresholds are unchanged. Omit `--browser` to collect only the original Node measurements. Replays automatically repeat the browser builds when the original run included them. The browser flag on a fresh quick run builds the same bundles as a full run.

### Browser size checks against v0.2.3

The pull request workflow checks each page and the combined prices, trading and all-exports bundles with esbuild. A 10% allowance applies separately to minified, gzip and Brotli bytes. A smaller page cannot offset growth on another page. The npm archive has a separate target in the weekly run.

```bash
previous=$(mktemp -d)
npm install --prefix "$previous" --ignore-scripts --no-save --no-audit --no-fund @pairlens/fast-exchange-connectors@0.2.3
bun run smoke --test-built --max-growth-percent 10 "$previous/node_modules/@pairlens/fast-exchange-connectors/dist"
bun run bench:sites --max-growth-percent 10
```

The last command checks a prices page and a trading page for every adapter in esbuild, Bun, Vite 7, Vite 8 and webpack. To test one adapter, add its name, as in `bun run bench:sites --max-growth-percent 10 okx`. Without the growth option, both commands require every measured size to shrink when a reference is present.

## Audit an existing result

Download the artifact from the run summary and extract it. Use the commit, Node, npm and Bun versions in `run.json`. Set `evidence` to the directory containing that file. For local measurements, check whether `modified` was true. A commit by itself cannot recover uncommitted changes.

```bash
evidence=/path/to/extracted/artifact
node scripts/competition/score.mjs "$evidence"
```

Scoring needs only Node and the repository scripts. For runs with browser results, the scorer verifies the seven bundles and bundler locks against the recorded checksums. It measures the saved bytes again with gzip and Brotli without executing them. It checks the input hashes in `SHA256SUMS`, package identities against the saved locks, client rotations, sample counts, timings and memory snapshots. It recomputes the verdict from the raw inputs without reading `results.json` or `report.md`. A full comparison exits with status 1 when a target fails, even when the evidence is valid. An incomplete run may have only partial files and an error in the job log. Checksums detect damaged inputs. Keep the original Actions run as the record of where those files came from.

To repeat the measurements, use a trusted artifact and run this from the same commit.

```bash
bun install --frozen-lockfile
bun run bench:competition --replay "$evidence"
```

This rebuilds the local npm archive and uses the saved manifests and lockfiles, including transitive versions and integrity hashes. A changed archive fails the integrity check. Package installation still needs npm access or a populated cache. Fresh samples will vary with the hardware, JIT compilation, garbage collection and host load. For a test of a different commit, start a fresh run.

## What must pass

| Check                | Requirement                                                                                                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Signed order latency | The candidate takes at most 90% of the fastest rival's time on every one of 18 targets, in the pooled results, all four consecutive groups and all 64 balanced combinations. |
| CPU time             | The candidate has the lowest median calling-thread CPU time per operation on each of 19 comparable workloads.                                                                |
| npm archive          | The candidate has the fewest compressed bytes.                                                                                                                               |
| Unpacked package     | The candidate has the fewest unpacked bytes.                                                                                                                                 |
| Memory               | The candidate wins both the median retained bytes after 9,000 requests and the median peak resident set size (RSS).                                                          |

Every row uses the rivals actually measured for that workload. A tie for first fails the strict size, memory and CPU checks. No target is decided from a rounded percentage. A passing result says nothing about network transit, queueing, fills, other venues or untested libraries.

### Signed orders

The weekly run uses the clock and request checks from the [original order experiment](order-latency.md). The current comparison adds [YGCC](https://github.com/yuzgecoguz/ygcc) alongside all five previous rivals. Each of twelve fresh processes runs four warmup rounds and fourteen measured rounds per operation. Each round gives each of the seven configurations 300 consecutive calls. Every client takes each position twice during measurement. This gives 50,400 timed calls per operation and client, or 1,058,400 in total. The launch order is recorded in `orders-01.csv` through `orders-12.csv`. The 64 combinations pick one launch from each of three starting rotations, so they overlap.

Each client signs a Binance Spot market buy, limit sell and cancellation. Dispatch ends at the transport. Completion ends when the public call resolves. Each stage has a median, a p95 and a p99. The fastest rival is selected separately for every comparison. The raw rows include stalls. To inspect just the latency checks, run the following command.

```bash
node scripts/competition/summarize-orders.mjs --consistent --combinations --json "$evidence"/orders-*.csv
```

| Label         | Client                                      |
| ------------- | ------------------------------------------- |
| branch        | The local npm archive                       |
| ccxt          | CCXT                                        |
| sdk           | binance with its default signer             |
| sdk-node-hmac | binance with its supported Node HMAC signer |
| official      | @binance/spot                               |
| api-node      | binance-api-node                            |
| ygcc          | @ygcc/ygcc                                  |

YGCC uses its Binance client with a single market loaded through a simulated exchange information request. Its built-in rate limiter is disabled, as for CCXT. Only YGCC's blocks use its global fetch transport. All seven configurations use the same order fields, equal length client IDs, dummy credentials and signed request checks. Each client's block starts are at least 320 ms apart. Samples from the older six-client benchmark must be scored with the original commit.

### CPU per operation

These tests use one fresh process per script with warmups and rotating blocks. The clock counts calling-thread CPU, so these rows cannot be compared directly with order wall times.

- `rest.csv` compares the candidate with CCXT on tickers, books, candles, trades, market buys, limit sells and cancellations for OKX and Binance. Binance market buys, limit sells and cancellations also include YGCC. For these three operations the four clients rotate through all four positions and all pairs of consecutive clients once per four rounds. Each client runs 12 measured rounds of at least 100 ms per operation.
- `stream.csv` compares delivery of an OKX book update with CCXT Pro over 18 measured rounds of at least 300 ms. The transport replays recorded messages.
- `binance-clients.csv` compares a Binance ticker, two book sizes and a page of 300 candles with binance and @binance/spot. Each client runs 12 measured rounds of at least 60 ms. The comparison uses the same numeric fields. The report also shows both SDKs' native results, which can return strings without conversion.

The CPU files retain the original labels. `main` is the latest published npm release and `branch` or `candidate` is the local archive. Published times give context and do not enter the ranking. The [earlier CPU comparison](competition.md) describes the fixtures.

### Package size and memory

`sizes.json` records the size and integrity from `npm pack --json` for the local archive and each competitor's exact version. These figures exclude third-party dependencies. They measure a complete package, which can cover a different number of exchanges. The [browser checks](performance.md) separately measure what a website downloads after bundling.

`memory.json` includes the snapshots for five fresh Node processes per client. After priming the verification code, each process collects garbage before importing the client and again after 3,000 market buys, 3,000 limit sells and 3,000 cancellations. This exercises the 5,000-entry order history. The client stays open. Retained bytes are the change in `heapUsed + arrayBuffers`. Peak RSS is the high water mark for the whole Node process, including startup. We compare the two medians independently. A lead in one cannot offset a loss in the other. Neither statistic measures all temporary allocations or establishes an absence of leaks.

## Weekly alerts

The [workflow](../.github/workflows/benchmark.yml) runs on Tuesdays at 04:17 UTC and supports manual runs. GitHub schedules it once the workflow is on the default branch. The summary and artifacts include failed results, with up to 90 days of artifact retention. A separate job with issue permissions opens one issue labeled `weekly-benchmark` on a default-branch failure, comments on subsequent failures and closes it after a full pass. A manual run on a different branch cannot change issues.

Pull requests run the scorer tests with `node --test scripts/competition/check-*.mjs`. They do not have to beat a moving npm release on shared CI hardware.
