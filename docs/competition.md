# How fast are the connectors compared with other clients?

The [follow-up order latency report](order-latency.md) covers the next round of changes, including p95 and p99 comparisons with Binance clients.

**Do not claim to be the fastest TypeScript market connector.** This build used less median CPU time than CCXT on all 15 comparisons. It also used less than Binance's official client on all four public reads. The independent `binance` client was quicker on a large book in its native format and on 300 candles even after converting the result to numbers.

A claim the measurements support is **“On Node 24, Fast Exchange Connectors used less median CPU time than CCXT 4.6.0 in 15 offline comparisons on OKX and Binance.”** Link the claim to these methods and results. A faster client can free CPU for more work. This experiment cannot predict how long an exchange will take to acknowledge or fill an order.

We compared the runtime in `114a4bd` with `main` at `b0d5018` (0.2.3). The [main branch comparison](performance.md) includes the browser download sizes, retained memory and exchange checks.

## Unified clients

[CCXT](https://github.com/ccxt/ccxt) is a direct comparison because its [unified API](https://github.com/ccxt/ccxt/wiki/Manual) includes market data, order entry and cancellations on both exchanges. We used the npm package `ccxt@4.6.0`. That package's JavaScript module reports 4.5.99 internally. The last row uses its Pro API.

Times are median microseconds of calling thread CPU per operation. Lower is better. The ratio divides CCXT time by this branch's time within each round and takes the median. The range gives the lowest and highest of three run medians. A win is a round in which this branch took less time than CCXT. Rounding and pairing mean the ratio can differ from dividing the displayed times.

| Venue   | Workload              |     Main |   Branch |     CCXT | CCXT / branch |     Run range |  Wins |
| ------- | --------------------- | -------: | -------: | -------: | ------------: | ------------: | ----: |
| OKX     | Ticker                |    16.83 |    11.63 |    36.91 |         3.15x | 2.64 to 3.35x | 35/36 |
| OKX     | Book, 400 per side    |   595.25 |   559.94 |   939.41 |         1.63x | 1.56 to 1.64x | 35/36 |
| OKX     | 100 hourly candles    |   134.52 |   104.89 |   275.62 |         2.52x | 2.37 to 2.58x | 36/36 |
| OKX     | 100 trades            |   154.16 |   140.78 |   592.45 |         4.19x | 4.17 to 4.22x | 36/36 |
| OKX     | Signed market buy     |    38.18 |    25.01 |    62.01 |         2.40x | 2.36 to 2.45x | 35/36 |
| OKX     | Signed limit sell     |    39.30 |    26.27 |    69.42 |         2.56x | 2.45 to 2.71x | 35/36 |
| OKX     | Signed cancel         |    30.53 |    20.03 |    42.91 |         2.08x | 1.98 to 2.15x | 36/36 |
| Binance | Ticker                |    24.07 |    11.27 |    34.43 |         3.10x | 2.90 to 3.17x | 36/36 |
| Binance | Book, 1,000 per side  | 1,343.93 | 1,230.84 | 1,993.50 |         1.62x | 1.50 to 1.67x | 33/36 |
| Binance | 100 hourly candles    |   130.31 |   113.97 |   240.54 |         2.19x | 2.05 to 2.20x | 36/36 |
| Binance | 100 trades            |   131.41 |   124.46 |   671.01 |         5.39x | 5.07 to 5.51x | 36/36 |
| Binance | Signed market buy     |    44.02 |    25.87 |    86.93 |         3.29x | 3.23 to 3.40x | 36/36 |
| Binance | Signed limit sell     |    43.51 |    26.02 |    92.74 |         3.49x | 3.40 to 3.67x | 36/36 |
| Binance | Signed cancel         |    29.13 |    18.32 |    57.16 |         3.11x | 3.06 to 3.22x | 36/36 |
| OKX     | Await one book update |     8.82 |     8.08 |    22.80 |         2.84x | 2.75 to 3.02x | 54/54 |

### What each client did

- **REST.** Both clients used their public APIs with BTC/USDT spot metadata loaded. Both received the same JSON text through an in-memory fetch function. Market and ticker records came from fixtures. Book, candle, trade and order replies were synthetic. CCXT rate limiting was off. The branch and main retained admission checks with a budget high enough to avoid delays. There was one request per call.
- **Orders.** The clients signed a market buy for 0.012 BTC, a limit sell for 0.012 BTC at 49,000 USDT and a cancellation by exchange ID. Tests used dummy credentials and repeated client IDs. They checked the route, method, signed payload, signature and shared response fields. There were no real orders, fills or exchange round trips.
- **Book stream.** We played 40 recorded OKX perpetual book messages through in-memory sockets, using one coin per contract in both clients. We compared CCXT Pro's `watchOrderBook` with a promise around `watchBook`. We awaited each update before sending the next one. This includes the clients' different socket adapters and delivery models. It measures sequential delivery with a waiting consumer. Throughput under backpressure remains untested.
- **Correctness.** Before timing and after each REST sample, the harness compares common fields, including every returned price level, trade and candle. It validates the number of requests and the last request and reply in the sample. The stream check independently reconstructs all price levels with maps and checks 921 complete views per client per process. It also checks each timed timestamp and each sample's last book. CCXT keeps extra fields and raw exchange data on many results, so equal shared values can require different amounts of work.

## Binance specialists

[Binance's official connector](https://github.com/binance/binance-connector-js) and [Siebly's TypeScript client](https://github.com/sieblyio/binance) provide a useful check on whether a single-venue client can be faster. These clients expose Binance's native formats. We also timed converting their output to comparable numeric fields. The table shows median microseconds of CPU per call. The branch uses a resolved market here. The fixtures, output shapes and transport adapters differ from the first experiment, so compare clients within a row.

| Read               |   Main | Branch | binance native | binance numeric | Official native | Official numeric |
| ------------------ | -----: | -----: | -------------: | --------------: | --------------: | ---------------: |
| 24-hour ticker     |  13.70 |  10.61 |          50.10 |           51.42 |          101.68 |            97.98 |
| 57 levels total    |  39.35 |  33.70 |          63.37 |           72.59 |          244.03 |           268.05 |
| 2,000 levels total | 986.27 | 837.39 |         534.52 |          888.97 |        5,742.31 |         5,991.62 |
| 300 hourly candles | 536.03 | 469.29 |         320.83 |          457.94 |        3,763.66 |         3,991.75 |

On 300 candles, the independent SDK with numeric conversion used about 4% less paired CPU time. It won 21 of 36 rounds. On 2,000 levels it was faster with raw strings, while the branch was faster after numeric conversion. This is one reason to state the workload and result format in any claim.

The specialist scripts use `binance@3.9.0` with a custom fetch function and clock sync disabled, and `@binance/spot@35.0.3` with an Axios 1.23.0 adapter and retries disabled. The ticker and small book are recordings, the large book is synthetic, and the candles repeat recorded rows with contiguous times. Each call must make exactly one GET. The checks include all shared fields and rows. Both native and converted paths include parsing.

## Scope and reproducibility

These are warmed, offline measurements on a shared Linux x64 host with Node 24.22.3. We timed repeated batches with `process.threadCpuUsage()`. This excludes most scheduling delays and CPU work on other threads. Three fresh processes per experiment rotated the order of the clients. Each used three warmups followed by 12 rounds of at least 100 ms per client for REST, 18 rounds of 300 ms for streaming or 12 rounds of 60 ms for the specialists. The tables pool the rounds across processes. Run ranges describe observed variation. They are not confidence intervals.

The comparison covers two venues, a small set of operations and one runtime. It does not rank browser performance, cold starts, peak memory, network latency, failure recovery or every library. For example, [Tardis](https://github.com/tardis-dev/tardis-node) supports historical and live market data. Its replay workload merits a separate comparison. We also tried bundling CCXT's OKX and Binance REST and Pro entry points with esbuild 0.28.2 for browsers. Each needed resolution for `crypto` in this configuration, so we make no like-for-like download size claim against CCXT.

### Repeat from the repository root

The commands below use the historical scripts at `c235e4e`. The [weekly benchmark](benchmark.md) also tests YGCC. To use the current REST script, install `@ygcc/ygcc` in a separate project and pass that directory after `"$work/ccxt"`. Use Node 24.22.3 and the Bun version in `package.json`. These dependencies go into separate temporary projects. The published connector has no dependency on the comparison clients.

```bash
bun install --frozen-lockfile
bun run build
work=$(mktemp -d)
for dir in previous ccxt specialists; do
  mkdir "$work/$dir"
  printf '%s\n' '{"private":true}' > "$work/$dir/package.json"
done
npm install --prefix "$work/previous" --ignore-scripts --no-save @pairlens/fast-exchange-connectors@0.2.3
npm install --prefix "$work/ccxt" --ignore-scripts --no-save ccxt@4.6.0
npm install --prefix "$work/specialists" --ignore-scripts --no-save @binance/spot@35.0.3 binance@3.9.0 axios@1.23.0
previous="$work/previous/node_modules/@pairlens/fast-exchange-connectors/dist"
for n in 1 2 3; do
  node scripts/competition/rest.mjs "$previous" dist "$work/ccxt" > "$work/rest$n.csv"
  node scripts/competition/stream.mjs "$previous" dist "$work/ccxt" > "$work/stream$n.csv"
  node scripts/competition/binance-clients.mjs "$previous" dist "$work/specialists" > "$work/binance-clients$n.csv"
done
```

For each REST and stream row, divide `cpu_us` by `calls`. The specialist CSV already gives CPU time per call. Match rows by workload, launch and round before dividing times. Use the median of those ratios for the relative comparison.
