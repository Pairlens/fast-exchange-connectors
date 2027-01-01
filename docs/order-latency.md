# Signed Binance Spot order latency

**All four groups passed all 18 targets. The pooled result also passed.** Across twelve launches, market buys at p99 took 27.13% less time to dispatch and 19.70% less time to complete than the fastest competing client. Those were the two misses in the [previous report](https://github.com/Pairlens/fast-exchange-connectors/blob/57a382b/docs/order-latency.md).

The result supports a claim about local, signed Binance Spot calls in this benchmark. It does not establish a worldwide speed ranking, a guarantee on every run or an advantage in exchange execution time. All single-adapter bundles shrank. The builds that include every trading adapter grew slightly from the previous branch. Hold the merge if every combined bundle must also stay at or below its previous size.

## The 18 targets

The target for each row was at most 90% of the lowest competing time in that row. We measured three operations at two points, each at p50, p95 and p99. All times are in microseconds. The lead is the reduction in elapsed time from the fastest rival in the new trials.

We compared Fast Exchange Connectors in `9dfdf82` with CCXT 4.6.0, binance-api-node 0.13.11, @binance/spot 35.0.3 and binance 3.9.0 with both its default signer and its supported custom signer using Node HMAC. The fastest rival in every pooled row was binance-api-node. The previous column gives our timings from the earlier twelve launches reported in `57a382b`. The trials ran at different times on a shared Linux x64 host with Node 24.22.3.

| Operation             | Percentile | Previous |     New | Best rival |    CCXT |   Lead |
| --------------------- | ---------- | -------: | ------: | ---------: | ------: | -----: |
| Market buy dispatch   | p50        |    9.891 |  8.0175 |     14.788 | 30.5495 | 45.78% |
| Market buy dispatch   | p95        |   26.164 |   17.24 |     33.493 | 106.482 | 48.53% |
| Market buy dispatch   | p99        |  102.998 |  75.206 |    103.206 | 229.248 | 27.13% |
| Market buy completion | p50        |   14.085 |  12.431 |     20.167 |  43.216 | 38.36% |
| Market buy completion | p95        |   39.395 |  28.751 |     49.247 |   154.3 | 41.62% |
| Market buy completion | p99        |  131.801 | 105.782 |    131.737 | 311.859 | 19.70% |
| Limit sell dispatch   | p50        |    10.82 |   8.364 |     15.993 | 30.2285 | 47.70% |
| Limit sell dispatch   | p95        |   22.851 |  12.912 |     27.508 |  77.257 | 53.06% |
| Limit sell dispatch   | p99        |  100.432 |  54.382 |     93.948 |  171.47 | 42.11% |
| Limit sell completion | p50        |   14.262 | 11.9315 |       21.4 |  40.528 | 44.25% |
| Limit sell completion | p95        |   33.282 |  19.163 |     43.034 | 102.466 | 55.47% |
| Limit sell completion | p99        |  119.066 |  71.529 |    114.601 | 218.354 | 37.58% |
| Cancel dispatch       | p50        |    6.222 |   4.969 |     10.353 |   18.05 | 52.00% |
| Cancel dispatch       | p95        |   11.896 |   8.554 |     18.741 |  44.389 | 54.36% |
| Cancel dispatch       | p99        |   62.477 |  47.004 |     68.369 |  128.82 | 31.25% |
| Cancel completion     | p50        |    8.276 |   7.159 |     15.683 | 27.2935 | 54.35% |
| Cancel completion     | p95        |   15.935 |   12.18 |     30.789 |  68.057 | 60.44% |
| Cancel completion     | p99        |   78.108 |   58.76 |     92.595 | 178.115 | 36.54% |

## How repeatable was it?

We ran four consecutive groups of three fresh processes. Each group used each starting rotation once. We kept every timed call, including stalls. The primary panel has 43,200 calls per operation and client configuration, or 777,600 in total. The smallest lead across the 72 group results was 15.70%. The original scoring script from `57a382b` produced the same pooled CSV as the new one.

| Group  | Previous passes | New passes | Market buy p99 dispatch lead | Market buy p99 completion lead |
| ------ | --------------: | ---------: | ---------------------------: | -----------------------------: |
| 1      |           15/18 |      18/18 |                       29.26% |                         18.74% |
| 2      |           18/18 |      18/18 |                       22.96% |                         15.70% |
| 3      |           16/18 |      18/18 |                       20.94% |                         18.09% |
| 4      |           18/18 |      18/18 |                       31.39% |                         24.52% |
| Pooled |           16/18 |      18/18 |                       27.13% |                         19.70% |

We also tried every way of selecting one launch per rotation from the twelve. Of 64 possible groups, 61 cleared all 18 targets, up from 11 in the previous panel. These combinations reuse launches, so they cannot estimate a probability of success. All 64 passed dispatch p99, with a minimum lead of 12.97%. The only three misses were market buy completion at p99, where the minimum lead was 5.21%.

A fresh three-launch check of `57a382b` before the changes also passed 16/18. Market buy p99 took 85.689 versus 84.566 microseconds at dispatch and 106.698 versus 109.424 at completion. The new pooled completion time of 105.782 is close to that fresh baseline. The competing time also moved, so the 19.70% lead should not be read as a 19.70% improvement due to the code alone.

Three additional launches without pauses passed 18/18. Market buy p99 took 72.044 versus 96.723 microseconds at dispatch and 99.460 versus 120.151 at completion. This separate burst test does not count towards the primary result.

## What changed

- Simple decimal ticks can accept exact, already formatted amounts without converting to and from big integers. Other steps, conversions and price rules keep the exact arithmetic. No order is rounded to fit.
- Synchronous signatures go straight to request assembly. Async signers still wait, preserve omitted fields, mask failures and release key state after close. Binance builds fewer temporary strings and objects for orders and cancellations.
- SHA-256 signing reuses temporary storage for short messages and hex output. The code clears the used bytes. Callers that need a byte array receive their own copy of the result.
- Built-in adapters select the account helpers they use. Custom adapters using the public `withAccount` keep the full set. Anyone overriding internal account or socket plumbing should check the change from `TopicPool.say` to `request` and `sayOn`. The internal signer may now return a signature directly or a promise.
- The package build follows the public declaration imports and leaves out 62 unreachable declaration files. It keeps all 109 JavaScript modules.

## Bundle sizes and checks

We built one trading page and one live price page per adapter with esbuild, Bun, Vite 7, Vite 8 and webpack. All 210 builds shrank in minified, gzip and Brotli bytes against both `57a382b` and `main` at `b0d5018` (v0.2.3). The table shows the range of bytes saved from `57a382b`.

| Page        | Builds |     Minified |       Gzip |     Brotli |
| ----------- | -----: | -----------: | ---------: | ---------: |
| Trading     |    105 | 374 to 2,085 | 139 to 758 | 110 to 772 |
| Live prices |    105 |   340 to 473 |  87 to 144 |  14 to 187 |

The npm archive fell from 252,074 to 225,594 bytes, a 10.5% reduction. Unpacked size fell from 867,775 to 781,260 bytes.

The combined esbuild pages below show minified, gzip and Brotli bytes in that order. When all accounts load together, the bundle retains all the optional helpers and their selection code. The combined trading page grew by 604 bytes gzip from the previous branch, and importing every entry grew by 676 bytes gzip. All three builds remain smaller than on `main` by all three measures.

| Combined page              |                        Main |             Previous branch |                         New |
| -------------------------- | --------------------------: | --------------------------: | --------------------------: |
| All 21 live price adapters |   169,698 / 60,704 / 52,828 |   160,514 / 59,404 / 51,807 |   159,957 / 59,329 / 51,738 |
| All 21 trading adapters    | 399,734 / 146,712 / 121,922 | 387,164 / 144,251 / 120,265 | 388,157 / 144,855 / 120,684 |
| All 29 entry points        | 401,947 / 147,651 / 122,532 | 391,721 / 146,122 / 121,766 | 392,785 / 146,798 / 122,266 |

All 1,746 tests passed from source and again against the installed package. The package checks covered all 29 entry points and six README examples on TypeScript 5, 6 and 7. We compared runtime exports and entry declarations, allowing for the `withAccount` re-export. Formatting, type checks, the build and package lint passed.

Additional checks matched 60,200 order validations, including refusal messages, 28,672 Binance Spot and Futures request descriptions and signatures, and 7,478 complete signed requests. We independently checked 20,352 HMAC outputs. Two final price parser edits affected Coinbase and HTX. All 39 local JavaScript modules loaded by the primary Binance benchmark were byte identical to the final build. The separate burst check used the final package build. No live orders were placed. The offline checks cover 21 adapters but cannot confirm how a live venue would handle an order.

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
node scripts/competition/summarize-orders.mjs --consistent "$work/group-"*.csv
```

The last command checks both the pooled result and each consecutive group of three files in command line order. It requires at least two groups. Each group must contain all three starting rotations, with full runs on the primary schedule. It rejects repeated paths and duplicate run data. Use `--json` to see which groups missed a target. To inspect just one group, pass its three files with `--gate` instead. That option checks the pooled result alone. To compare with the previous branch, build `57a382b` in a separate checkout and pass its `dist` directory to the current script. Keep the results separate.

## What the timer includes

- The clock starts immediately before the public client call, with a warm account and a loaded BTC/USDT market. The unified clients use market names. The specialists use the exchange symbol. All clients sign each request with dummy credentials. Fast Exchange Connectors validates the order and applies request weights. The test allows ample budget and disables CCXT throttling. No client waits for a real venue.
- Dispatch ends when the in-memory HTTP transport receives a request. Completion ends when the public call resolves after processing the synthetic reply. Each library returns its usual result. The official SDK reads its response through `.data()`. A transport hook replaces `node-fetch` in the benchmark process for binance-api-node. The harness blocks outgoing sockets.
- The simulated orders buy 0.012 BTC at market or sell 0.012 BTC at a limit of 49,000 USDT. Cancellations use an exchange order number. Calls have fresh IDs of matching length. Outside the timer, the script verifies a single request, HTTP method and route, API key, signature, timestamp, order fields and matching results. These are local timings. They exclude DNS, TLS, exchange queues, matching, settlement and the time until a fill arrives.
- Each fresh Node process runs four warmup and twelve measured rounds per operation. Each client submits 300 calls in sequence per round. Clients rotate through the six positions, with three different starting orders across launches. The primary schedule spaces each client's block starts by at least 320 ms. This keeps the connector's increasing signing clock within the test window. The separate burst test removes this pause and relaxes the clock check. Its timestamps can run ahead of wall time.
- The script pools individual calls, uses the median and nearest ranks for p95 and p99 and keeps all timed samples, including stalls. It selects the fastest competing client independently for each metric. The host is shared. Results can move between launches. This workload does not establish production throughput or performance at other venues.
