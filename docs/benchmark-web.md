# What a trading page downloads

**For a browser trading page with Binance and OKX, Fast Exchange Connectors used 78% fewer gzip bytes and 75% fewer Brotli bytes than CCXT 4.6.0.** We built both clients with esbuild 0.28.2, imported only those two exchanges and checked signed spot market buys on both.

This comparison supports naming CCXT and the two exchanges. It cannot establish that the package is the world's smallest multi-exchange library or the fastest client for live orders. The smaller Binance-only gzip result also reversed with Brotli.

## Browser size

A fresh installation and a locked replay at `61736b1` produced identical bytes for each of the seven bundles. The local npm archive matched the [previously tested build](benchmark-ids.md) byte for byte. The benchmark changes add no runtime dependency.

| Exchanges       | Client                   | Minified bytes | gzip bytes | Brotli bytes |
| --------------- | ------------------------ | -------------: | ---------: | -----------: |
| Binance and OKX | Fast Exchange Connectors |        101,921 |     41,403 |       37,159 |
| Binance and OKX | Published v0.2.3         |        110,412 |     42,262 |       37,924 |
| Binance and OKX | CCXT 4.6.0               |        804,289 |    189,454 |      151,071 |
| Binance         | Fast Exchange Connectors |         88,339 |     36,260 |       32,618 |
| Binance         | Published v0.2.3         |         96,444 |     37,100 |       33,324 |
| Binance         | binance-api-node 0.13.11 |        137,958 |     37,179 |       31,704 |
| Binance         | CCXT 4.6.0               |        629,449 |    154,277 |      126,586 |

Adding OKX to the Binance factory cost 5,143 gzip bytes or 4,541 Brotli bytes. Both connectors reuse the same core. The 173,198-byte compressed npm archive includes all 17 exchanges, declarations and documentation. The binance-api-node archive is 124,401 bytes. Neither archive size predicts a page's download.

Each build exports a factory per exchange, bundles its dependencies and uses the same minification and compression settings. Following [CCXT's guidance on custom browser builds](https://docs.ccxt.com/docs/install), we used its individual REST modules. We omitted Node crypto in CCXT, as in its browser build, and the Node proxy agent in binance-api-node. These comparisons cover HMAC orders. They do not test server-only proxy or RSA features, compare every method, or require both clients to offer the same range of products.

The [weekly benchmark](benchmark.md) runs each factory in a JavaScript context with web APIs, checks the output of signing against the request, and verifies the returned order ID. We also loaded the same seven bundles in headless Chromium 156 and checked all ten simulated market buys. No requests went to an exchange.

## Signed Binance Spot orders against binance-api-node

We compared the two clients directly because the [19 existing CPU comparisons](benchmark-ids.md) cover CCXT, binance and @binance/spot. These extra measurements use the same local package and binance-api-node 0.13.11. Each row gives the median CPU time in microseconds per operation. Compare clients within a row. The runtimes use different clocks and test harnesses.

| Runtime and operation | Fast Exchange Connectors | binance-api-node | CPU reduction |
| --------------------- | -----------------------: | ---------------: | ------------: |
| Node market buy       |                   15.136 |           26.373 |         42.6% |
| Node limit sell       |                   13.261 |           28.188 |         53.0% |
| Node cancel           |                    8.840 |           19.049 |         53.6% |
| Chromium market buy   |                    19.33 |            49.64 |         61.1% |
| Chromium limit sell   |                    20.06 |            52.85 |         62.0% |
| Chromium cancel       |                    14.26 |            41.83 |         65.9% |

- **Node 24.22.3 on Linux.** Each operation used less calling-thread CPU in all six launches. We measured 144 batches of 300 calls per client per operation using the Linux thread CPU clock. Each batch included signing, transport capture, completion and reading the reply. The harness verified every request and result after timing. The clients alternated which went first.
- **Chromium 156 on Linux.** Each operation used less renderer main-thread CPU in all six pairs of fresh browser contexts. Each page processed 9,000 requests in 45 blocks of 200. We excluded the first block per operation from CPU timing as warmup and took the median of the remaining 14 block means per page, then the median across pages. Browser timing included the local transport, reply assertions and instrumentation. It excluded work on other threads, including Web Crypto workers.

The two clients signed the same order fields with dummy credentials. These are CPU measurements on a shared host. They do not measure total system CPU, network time, exchange processing or fills. In the previous full latency test, the 10% lead held in 64, 52 and 63 of 64 combinations across three runs. All three passed the 18 pooled targets.

## Memory depends on what is counted

| Measure in bytes                             | Fast Exchange Connectors | binance-api-node | Change |
| -------------------------------------------- | -----------------------: | ---------------: | -----: |
| Chromium sampled peak JS heap                |                4,364,468 |       10,213,770 | -57.3% |
| Chromium retained JS heap increase           |                1,241,750 |          651,476 | +90.6% |
| Node peak process RSS                        |               66,932,736 |       63,315,968 |  +5.7% |
| Node retained heap and array buffer increase |                2,303,672 |        3,865,832 | -40.4% |

In Chromium, the connector had a lower sampled peak and a larger retained heap increase in all six pairs. The harness sampled V8 heap use after import, after each block before exporting the captured requests, and after final garbage collection. These samples include harness data and can miss brief spikes. The retained measurement subtracts the starting heap from the final heap after collection with the client open. The connector keeps its rate limiter and bounded order history enabled.

The Node rows come from the five-process medians in the previous full benchmark. In six additional pairs, the connector's median peak RSS was 0.2% lower and it won three pairs. This is insufficient evidence of a consistent Node peak memory win. Browser heap and Node process RSS measure different things.

## Repeat the comparison

Run `bun run bench:competition --browser` in a clean checkout. See the [benchmark instructions](benchmark.md) for replay and offline scoring. The weekly runner includes the bundle measurements and signing checks. The extra Node thread CPU and headless Chromium experiments above were run separately. Their scripts, raw samples and verification commands accompany the measurement report.
