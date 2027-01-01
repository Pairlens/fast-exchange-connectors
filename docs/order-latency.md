# Signed Binance Spot order latency

**The final three launches met the 10% target on all 18 measurements. Across all twelve launches, 16 passed.** Fast Exchange Connectors recorded the lowest pooled latency in every row. The two misses were market buys at p99. Dispatch took 7.53% less time and completion took 6.53% less than the fastest rival. A claim of a consistent 10% lead would overstate the evidence.

We tested the order path in `4c5d4fb` against CCXT 4.6.0, binance-api-node 0.13.11, @binance/spot 35.0.3 and binance 3.9.0 with both its default signer and its supported custom signer using Node HMAC. The fastest rival in every pooled row was binance-api-node. These are elapsed microseconds on Node 24.22.3 on a shared Linux x64 host. No request reached an exchange.

## Primary results

Use the pooled results to judge repeatability. Each client supplied 43,200 timed calls per operation. The two columns on the right show the reduction in elapsed time from the fastest rival. Positive numbers favor Fast Exchange Connectors.

| Operation             | Our p95 | Best rival p95 | Our p99 | Best rival p99 | p95 lead | p99 lead |
| --------------------- | ------: | -------------: | ------: | -------------: | -------: | -------: |
| Market buy dispatch   |   26.16 |          39.28 |  103.00 |         111.38 |   33.38% |    7.53% |
| Market buy completion |   39.40 |          55.88 |  131.80 |         141.00 |    29.5% |    6.53% |
| Limit sell dispatch   |   22.85 |          37.08 |  100.43 |         114.03 |   38.38% |   11.93% |
| Limit sell completion |   33.28 |          50.51 |  119.07 |         140.76 |   34.11% |   15.41% |
| Cancel dispatch       |   11.90 |          19.66 |   62.48 |          77.53 |   39.48% |   19.41% |
| Cancel completion     |   15.94 |          33.88 |   78.11 |         108.48 |   52.96% |    28.0% |

To clear the remaining thresholds with these rival timings, market buy p99 needs to reach 100.24 µs for dispatch and 126.90 µs for completion. That requires another 2.75 µs and 4.90 µs respectively. Rerun the rivals when evaluating a new version. The target moves with them.

## Repeatability

Three groups of three fresh Node processes tested the optimized Spot order code. A fourth group of three ran after the price bundle changes. Across those builds, the Spot runtime was identical apart from a comment that allows bundlers to drop an unused regular expression. The other JavaScript changes were confined to the separate Futures adapter. The four groups passed 15, 18, 16 and 18 of 18 checks. None of the samples was trimmed.

The final group and the separate burst test each had 10,800 measurements per client and operation. Both cleared all 18 thresholds. Here is how the lead varied. The burst schedule cannot establish that a real exchange would accept every timestamp.

| Operation             | Final group p95 lead | Final group p99 lead | Burst p95 lead | Burst p99 lead |
| --------------------- | -------------------: | -------------------: | -------------: | -------------: |
| Market buy dispatch   |               40.06% |               14.48% |         29.28% |         16.22% |
| Market buy completion |               32.49% |               14.55% |         26.32% |         13.52% |
| Limit sell dispatch   |               44.67% |               19.31% |         36.07% |         19.82% |
| Limit sell completion |               45.38% |               21.32% |         41.71% |          19.8% |
| Cancel dispatch       |               39.86% |               14.84% |         33.15% |         11.69% |
| Cancel completion     |                54.2% |               21.32% |         44.64% |         19.05% |

## Change from the previous branch

The previous optimization branch at `84af59a` ran three times with the same bounded schedule. The last three launches with this change are shown alongside it. Each set ran at a different time. The competing client also varied between runs, so these changes include machine noise. Compare the pooled results above before making a claim.

| Dispatch   | Previous p50 | Final p50 | Previous p95 | Final p95 | Previous p99 | Final p99 | CCXT p95 in final group | CCXT p99 in final group |
| ---------- | -----------: | --------: | -----------: | --------: | -----------: | --------: | ----------------------: | ----------------------: |
| Market buy |        12.76 |      9.91 |        32.81 |     21.07 |        99.40 |     85.41 |                   98.90 |                  240.40 |
| Limit sell |        13.70 |     10.79 |        29.86 |     18.01 |       116.93 |     84.27 |                   78.49 |                  192.62 |
| Cancel     |         7.92 |      6.25 |        18.85 |     11.35 |        76.66 |     55.30 |                   45.38 |                  120.27 |

The earlier [comparison with main](performance.md) and [client comparison](competition.md) cover other workloads and the previous runtime. Their CPU times measure a different quantity from the elapsed times here.

## What changed

- Order placement validates and prepares the request in one asynchronous function. Key checks, trigger checks, leverage, depth, price protection, order recovery and request budgets still run where required.
- The SHA-256 signer reuses the storage of a destroyed HMAC clone. The prepared key state belongs to the account key. Each call returns its own digest. Tests compare results with Node crypto across key changes, Unicode input and account closure.
- Binance Spot builds the signed order fields directly from validated values and escapes both identifiers. It reads a filled quantity once when deriving the average price. Binance Futures builds its lookup maps without temporary arrays.
- A few validation and account error messages are shorter. Use the structured error kind when handling failures in application code.

## Bundle and compatibility checks

The reference is the previous branch at `84af59a`. The final runtime is `7e7968a`. Only the Binance Futures account adapter changed after the last three Spot launches. That module is outside the Spot import graph.

| Measurement in bytes              | Previous |   Final | Saved |
| --------------------------------- | -------: | ------: | ----: |
| npm archive                       |  252,197 | 252,074 |   123 |
| Unpacked package                  |  869,500 | 867,775 | 1,725 |
| All 29 entries together, minified |  392,624 | 391,721 |   903 |
| All entries, gzip                 |  146,158 | 146,122 |    36 |
| All entries, Brotli               |  121,885 | 121,766 |   119 |

We built trading and live price pages for each of 21 adapters with esbuild, Bun, Vite 7, Vite 8 and webpack. All 105 trading builds shrank by 597 to 911 bytes minified, 74 to 194 bytes gzip and 7 to 240 bytes Brotli. Each of the 105 price builds stayed the same size or shrank. Each of the 210 builds was smaller than v0.2.3 in all three measurements. We retested the two affected Futures pages in all five bundlers after the last adapter change.

All 1,738 tests passed from source and again against the installed package. The six README examples compiled under TypeScript 5, 6 and 7. All 29 public entry points retained their export names and declaration files. We compared 28,672 Spot and Futures request descriptions and signatures with the previous branch, including ordinary orders, triggers, cancellations and lookups. A separate check matched 7,478 complete signed requests and independently checked 20,352 HMAC outputs across the two builds. The checks use fixtures and synthetic requests. They cannot verify that an exchange would accept a live order.

## Checks beyond Binance

The paired Node benchmark alternated the previous branch and this order path for 15 samples. On OKX the median paired change in CPU time was -9.3% for placing a market order by name, -10.5% for a resolved market, -10.2% for cancellation and -1.2% for a book frame reaching a listener. Validation alone with a resolved market measured 7.9% higher, with six of fifteen pairs faster. Retained memory after one order was approximately 6,603 bytes versus 6,589. The connection and book implementations are unchanged.

The Kraken and Bitfinex CPU measurements varied between runs. Kraken cancellations took 8.8% more in the first comparison, then 0.3% and 1.1% more in two repeats. They merit another check on a dedicated host. Other work ran on separate cores during these CPU checks. These are secondary checks and do not enter the Binance elapsed time results. The 10% target remains unproven for other venues and workloads.

## How to reproduce the order trials

Use the repository root, Node 24.22.3 and Bun 1.5.0. The comparison clients go into temporary projects. None ships with the library. Each CSV contains all timed requests for one launch. Set `--quick` on both scripts for a wiring check.

```bash
set -eu
bun install --frozen-lockfile
bun run build
work=$(mktemp -d)
for dir in unified specialists single; do
  mkdir "$work/$dir"
  echo '{"private":true}' > "$work/$dir/package.json"
done
npm install --prefix "$work/unified" --ignore-scripts --no-save ccxt@4.6.0
npm install --prefix "$work/specialists" --ignore-scripts --no-save binance@3.9.0 @binance/spot@35.0.3 axios@1.23.0
npm install --prefix "$work/single" --ignore-scripts --no-save binance-api-node@0.13.11

for group in a b c d; do
  for n in 0 1 2; do
    RUN=$n node scripts/competition/binance-orders.mjs dist \
      "$work/specialists" "$work/unified" "$work/single" > "$work/group-$group-$n.csv"
  done
done
for n in 0 1 2; do
  RUN=$n node scripts/competition/binance-orders.mjs dist \
    "$work/specialists" "$work/unified" "$work/single" --burst > "$work/burst-$n.csv"
done
node scripts/competition/summarize-orders.mjs "$work/burst-"*.csv
node scripts/competition/summarize-orders.mjs --gate "$work/group-"*.csv
```

To inspect a single group, pass just its three files. The last command exits with an error if any p50, p95 or p99 takes more than 90% of the fastest rival's time for that row. It requires equal numbers of full runs with each starting order and refuses mixed schedules. Use `--json` for structured output. To compare with the earlier branch, build `84af59a` in a separate checkout and pass its `dist` directory to the current script. Keep the results separate.

## What the timer includes

- The clock starts immediately before the public client call, with a warm account and a loaded BTC/USDT market. The unified clients use market names. The specialists use the exchange symbol. All clients sign each request with dummy credentials. Fast Exchange Connectors validates the order and applies request weights. The test allows ample budget and disables CCXT throttling. No client waits for a real venue.
- Dispatch ends when the in-memory HTTP transport receives a request. Completion ends when the public call resolves after processing the synthetic reply. Each library returns its usual result. The official SDK reads its response through `.data()`. A transport hook replaces `node-fetch` in the benchmark process for binance-api-node. The harness blocks outgoing sockets.
- The simulated orders buy 0.012 BTC at market or sell 0.012 BTC at a limit of 49,000 USDT. Cancellations use an exchange order number. Calls have fresh IDs of matching length. Outside the timer, the script verifies a single request, HTTP method and route, API key, signature, timestamp, order fields and matching results. These are local timings. They exclude DNS, TLS, exchange queues, matching, settlement and the time until a fill arrives.
- Each fresh Node process runs four warmup and twelve measured rounds per operation. Each client submits 300 calls in sequence per round. Clients rotate through the six positions, with three different starting orders across launches. The primary schedule spaces each client's block starts by at least 320 ms. This keeps the connector's increasing signing clock within the test window. The separate burst test removes this pause and relaxes the clock check. Its timestamps can run ahead of wall time.
- The script pools individual calls, uses the median and nearest ranks for p95 and p99 and keeps all timed samples, including stalls. It selects the fastest competing client independently for each metric. The host is shared. Results can move between launches. This workload does not establish production throughput or performance at other venues.
