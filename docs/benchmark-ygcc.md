# Signed orders against YGCC, CCXT and the Binance clients

**Decision.** Keep the improved cancellation and the extra coverage on the performance branch. Hold the release under the strict performance targets. The numbers support a specific Binance Spot latency claim. YGCC led every measured latency comparison on Bybit and OKX, so a market-wide claim would be incorrect.

On [commit 838a49b](https://github.com/Pairlens/fast-exchange-connectors/commit/838a49b), Pairlens had the lowest pooled latency in all 18 Binance Spot comparisons. It cleared the 10% margin in **16 of 18** pooled metrics and **13 of 64** combinations. YGCC was the fastest competitor on all 18. The two misses were market buys at p99. All 630 browser size checks passed.

## What changed for a trader

- With an empty local history and an ordinary Binance order, cancelling by client ID now takes one signed DELETE. The previous connector needed a GET and a DELETE. A separate offline USD-M request check confirmed that safe-cex also sends one DELETE. There is no estimate of exchange latency here.
- Known order numbers still take priority. After a lost reply the connector checks the order before reporting what happened. It can follow a triggered order to its new number without resending the same cancellation. A conditional order looked up by number can now require two additional reads after a regular cancellation reports a missing order. Binance's conditional cancellation takes no symbol, so the connector verifies the market and identifier before sending it. See [Binance Spot trading](https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/trade) and [USD-M trading](https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/trade).
- Node reuses the native signing key for a credential object. Each request creates a fresh HMAC. Closing an account or changing the secret invalidates the cached key. Increasing order IDs use fewer temporary strings. Built-in adapters import leverage, serialized requests and separate fill histories only when needed. The public custom adapter helper retains all three.
- The [weekly run](benchmark.md) includes YGCC in addition to the earlier clients. It resolves current npm releases, saves lockfiles and checks their versions. The [Bybit and OKX harness](../scripts/competition/venues/README.md) runs separately.

## Binance Spot

Times are in microseconds, in p50 / p95 / p99 order. Each completion includes the simulated response and client parsing. Dispatch stops at the transport handoff. Calls use BTC/USDT and distinct client IDs for the latency comparison.

| Order      |              Pairlens |                   YGCC |   Siebly with Node HMAC |                    CCXT |
| ---------- | --------------------: | ---------------------: | ----------------------: | ----------------------: |
| Market buy | 8.94 / 31.82 / 145.78 | 11.47 / 41.70 / 155.69 | 26.17 / 122.58 / 400.33 | 47.39 / 260.91 / 760.66 |
| Limit sell | 8.16 / 28.88 / 122.90 | 11.73 / 44.03 / 157.30 | 26.15 / 118.18 / 342.15 | 43.51 / 229.79 / 620.58 |
| Cancel     |  6.42 / 14.31 / 94.05 |  9.35 / 33.35 / 126.65 | 24.26 / 114.98 / 322.94 | 28.38 / 141.94 / 458.34 |

The market-buy dispatch p99 was 105.224 µs versus 115.190 µs for YGCC, an 8.65% lead. Completion p99 was 145.781 µs versus 155.694 µs, a 6.37% lead. At the observed competitor time, completion would need to be at most 140.1246 µs to meet the pooled goal.

| Rival                 | Pooled wins | Pooled leads of 10% or more | Combinations clearing 10% | Smallest pooled lead |
| --------------------- | ----------: | --------------------------: | ------------------------: | -------------------: |
| CCXT                  |       18/18 |                       18/18 |                     64/64 |               76.55% |
| Siebly                |       18/18 |                       18/18 |                     64/64 |               93.08% |
| Siebly with Node HMAC |       18/18 |                       18/18 |                     64/64 |               63.58% |
| @binance/spot         |       18/18 |                       18/18 |                     64/64 |               82.36% |
| binance-api-node      |       18/18 |                       18/18 |                     64/64 |               40.71% |
| YGCC                  |       18/18 |                       16/18 |                     13/64 |                6.37% |

There were 1,058,400 timed calls in the final run. Each client had 50,400 samples per operation over twelve launches. Each of the 64 combinations chooses one launch from each of three starting rotations. The combinations reuse measurements. They are not independent replications. Pairlens led on all 18 metrics by any margin in 49 combinations. Two of four consecutive groups passed the full 10% test. In the weakest combination, launches 7, 11 and 3, market-buy completion p99 took 8.25% longer than the fastest rival.

### What varied across runs

| Connector on the seven-client panel | Pooled 10% targets | Combinations passing all targets | Market-buy completion p50 / p95 / p99 |
| ----------------------------------- | -----------------: | -------------------------------: | ------------------------------------: |
| Starting branch at 0a55a77          |              18/18 |                            26/64 |                 9.23 / 27.75 / 125.29 |
| First build at cb5a4a5              |              17/18 |                             5/64 |                 8.69 / 23.83 / 111.22 |
| Final build at 838a49b              |              16/18 |                            13/64 |                 8.94 / 31.82 / 145.78 |

The starting package was built at 8482e69. Only docs and measurement scripts changed through 0a55a77. The final median was lower for all three jobs than the starting branch. All three completion p99 values were higher. The extra competitor and longer rotation make these scores different from previous six-client runs. The new comparison does not demonstrate a consistent tail improvement. YGCC's own market-buy completion p99 ranged from 119.26 to 155.69 µs between the two new runs.

The first market buy of each measured block took a median 111.81 µs for Pairlens and 107.68 µs for YGCC. The other 299 calls per block took medians of 8.94 µs and 11.46 µs. Block starts were 0.33% of calls and contributed 48 of the 503 Pairlens observations strictly above p99. All calls were kept. This suggests testing intermittent orders on a quiet dedicated host before further changes. It does not isolate a cause.

## Bybit and OKX

The leader changed on both venues. YGCC recorded the lowest time on all 36 latency metrics and all six process CPU comparisons. Pairlens finished ahead of CCXT on all 42. For an OKX market buy, the median completion was 8.44 µs for YGCC, 12.18 µs for Pairlens and 31.36 µs for CCXT. A speed claim based on Binance alone would miss this difference.

These are separate spot comparisons against CCXT and YGCC. Each entry below is the median of three launch statistics. Each launch measured 2,400 calls per client and operation, for 129,600 timed calls across the two venues. The tests verify each signed request, order intent and response ID or cancellation. The process CPU samples include other threads, so keep them separate from the weekly CPU result.

| Venue | Latency wins | Leads of 10% or more | Process CPU wins |
| ----- | -----------: | -------------------: | ---------------: |
| Bybit |         0/18 |                 0/18 |              0/3 |
| OKX   |         0/18 |                 0/18 |              0/3 |

### Bybit ETH/BTC completion

| Order      |               Pairlens |                  YGCC |                    CCXT |
| ---------- | ---------------------: | --------------------: | ----------------------: |
| Market buy | 11.74 / 51.19 / 198.58 | 9.24 / 25.72 / 145.54 | 32.93 / 201.05 / 575.39 |
| Limit sell | 11.43 / 52.95 / 168.81 | 8.97 / 42.25 / 103.81 | 32.51 / 242.86 / 538.92 |
| Cancel     |  9.69 / 46.39 / 170.44 |  5.91 / 31.02 / 93.25 | 21.41 / 148.21 / 279.10 |

### OKX BTC/USDT completion

| Order      |               Pairlens |                  YGCC |                    CCXT |
| ---------- | ---------------------: | --------------------: | ----------------------: |
| Market buy | 12.18 / 48.80 / 212.64 | 8.44 / 20.52 / 109.80 | 31.36 / 134.58 / 426.82 |
| Limit sell | 11.88 / 45.88 / 197.33 |  7.33 / 14.10 / 96.64 | 30.51 / 143.53 / 451.63 |
| Cancel     |  9.26 / 42.69 / 131.06 |  6.37 / 24.87 / 96.08 | 19.90 / 100.48 / 270.18 |

### Where to investigate next

Bybit and OKX currently make a byte array and then encode the signature. A separate Node experiment requested the encoded string directly from the native HMAC. These are medians of 16 block averages, with 5,000 signing calls per block. The experiment compared default-region order headers with dummy credentials. It does not time the whole order and the trial code is not part of the connector.

| Signer | Current µs | Trial µs | Reduction |
| ------ | ---------: | -------: | --------: |
| bybit  |      3.962 |    2.616 |   -51.44% |
| okx    |      4.647 |    3.204 |   -45.05% |

The signing experiment saved about 1.35 µs per Bybit request and 1.44 µs per OKX request in isolation. Those differences are smaller than the respective median market-buy completion gaps. Profile the remaining request preparation, response parsing and order tracking before treating this as a complete fix.

## Node CPU and memory

The three Binance order rows below use a fixed client ID for throughput testing. They compare median calling-thread CPU microseconds per operation. The release column is the published main version, 0.2.3. Binance order CPU fell by 66% to 71% against that release. The other 16 scored CPU jobs compare against CCXT or specialist SDKs returning comparable numeric data. Four additional comparisons with raw SDK responses are displayed separately in the machine report.

| Binance order | Version 0.2.3 | Candidate |  YGCC |  CCXT | CPU reduction from 0.2.3 |
| ------------- | ------------: | --------: | ----: | ----: | -----------------------: |
| Market buy    |         35.26 |     11.83 | 17.26 | 63.74 |                   66.45% |
| Limit sell    |         28.03 |      9.41 | 16.71 | 58.78 |                   66.44% |
| Cancel        |         26.89 |      7.90 | 13.35 | 38.42 |                   70.61% |

| Run                | Scored wins | Missed operations | OKX book, Pairlens | OKX book, CCXT |
| ------------------ | ----------: | ----------------: | -----------------: | -------------: |
| First build        |       19/19 |              None |             332.26 |         565.11 |
| Final build        |       18/19 |          okx/book |             593.07 |         588.91 |
| Final build repeat |       19/19 |              None |             297.20 |         536.26 |

The final build used less CPU than version 0.2.3 in 17 of 19 workloads on the weekly run. The two higher results were the OKX order book and Binance trades. The additional CPU run used the same packages with fresh processes. It won all 19 peer comparisons. Against version 0.2.3, the repeat was lower in 18, but OKX stream CPU increased 3.76% from 5.63 to 5.84 µs. The weekly run had been lower on that stream. These changes between runs limit any claim of consistency.

Each memory row is a median of five fresh processes, with 9,000 signed requests per process. Retained memory measures added heap and array buffers after garbage collection. Peak RSS includes the entire process.

| Client                | Retained MiB | Peak RSS MiB |
| --------------------- | -----------: | -----------: |
| Pairlens              |        1.183 |       56.703 |
| CCXT                  |       54.895 |      194.664 |
| Siebly                |        5.494 |      119.219 |
| Siebly with Node HMAC |        4.989 |       97.000 |
| @binance/spot         |        5.205 |       73.520 |
| binance-api-node      |        3.670 |       60.625 |
| YGCC                  |        6.369 |       71.531 |

The final median peak RSS was 6.47% lower than binance-api-node. The first build used 60.89 MiB versus 59.91 MiB for binance-api-node.

## Chromium

### Binance Spot

Pairlens used less CPU and less retained memory in every pair against binance-api-node. The combined CPU median was 69.47% lower. The retained heap advantage was only 0.60%.

The first comparison uses six pairs of fresh pages. Each positive lead means fewer microseconds or bytes for Pairlens. CPU is measured on the page's main thread.

| Measure                           | Pairlens | binance-api-node |    Lead | Pairs won |
| --------------------------------- | -------: | ---------------: | ------: | --------: |
| Retained JS heap, KiB             |   635.31 |           639.11 |  +0.60% |       6/6 |
| Retained with backing stores, KiB |   764.52 |           773.97 |  +1.22% |       6/6 |
| Market buy CPU, µs                |    18.81 |            58.70 | +67.95% |       6/6 |
| Limit sell CPU, µs                |    17.66 |            60.74 | +70.93% |       6/6 |
| Cancel CPU, µs                    |    14.37 |            49.23 | +70.82% |       6/6 |
| Combined elapsed time, µs         |    11.50 |            51.75 | +77.78% |       6/6 |
| Combined CPU, µs                  |    17.08 |            55.93 | +69.47% |       6/6 |

### Browser change from the starting branch

The previous table reports a lead over the competitor. In this table, positive changes mean the candidate used more time or memory than the earlier branch. Each of the two runs compared six page pairs with alternating blocks. Each browser cancel used an exchange order number. That path already used one request. The client ID improvement affects a different path.

| Metric                       | First change | Second change | Pairs with lower cost |
| ---------------------------- | -----------: | ------------: | --------------------: |
| Market buy CPU               |       -1.40% |        +6.97% |                  5/12 |
| Limit sell CPU               |       +2.65% |        -9.54% |                  7/12 |
| Cancellation CPU             |      +13.86% |        -0.31% |                  3/12 |
| Combined CPU                 |       +0.45% |        -0.53% |                  4/12 |
| Cancellation elapsed time    |       +8.96% |        -1.54% |                  4/12 |
| Retained with backing stores |       +0.65% |        +0.63% |                  0/12 |

The cancellation CPU increase in the first run did not repeat at the same magnitude. Only three of twelve pairs improved. Combined CPU was within 1% either way. Retained memory including backing stores increased by about 0.65% in both runs. Treat the browser regression check as unresolved even though the candidate led binance-api-node.

### Binance USD-M futures

Pairlens had the lowest elapsed time in each of eight rounds. The separate market-buy test uses the median of eight page results. It checked 35,200 signed requests including warmups. Each page result is the median of ten block averages. Fast Trading API sends a batch of one in a module worker. The time includes worker messaging and the bytes include its entry module and Binance worker. Pairlens and CCXT request RESULT and return an exchange order number. Fast Trading API and safe-cex use the default response format and return client IDs.

| Client           | Elapsed µs | Minified bytes | gzip bytes | Brotli bytes |
| ---------------- | ---------: | -------------: | ---------: | -----------: |
| Pairlens         |      38.50 |         93,083 |     38,323 |       34,444 |
| safe-cex         |     372.00 |        643,164 |    191,076 |      153,146 |
| CCXT             |     133.50 |        629,449 |    154,277 |      126,586 |
| Fast Trading API |     241.75 |         65,245 |     18,817 |       16,525 |

Using safe-cex's internal Binance import reduced it to 123,536 gzip bytes. Fast Trading API was smaller for Binance alone and for Binance plus Bybit, at 36,466 versus 42,702 gzip bytes for two venues. Loading Binance Futures, Bybit Futures and Hyperliquid together used 65,084 gzip bytes for Pairlens versus 68,175 for the Fast Trading API entry and three workers. The last comparison covers delivered assets only. It does not establish feature parity. In the Binance Futures build, the account, exchange and order-history modules together accounted for 26,331 of 93,083 minified bytes. Removing them would change the API. A direct browser build of YGCC required Node modules for events, compression and crypto, so no client with polyfills was ranked.

## Distribution size

| Binance Spot client | Minified bytes | gzip bytes | Brotli bytes |
| ------------------- | -------------: | ---------: | -----------: |
| Pairlens            |         90,627 |     37,555 |       33,683 |
| Version 0.2.3       |         96,444 |     37,100 |       33,324 |
| binance-api-node    |        137,958 |     37,179 |       31,704 |
| CCXT                |        629,449 |    154,277 |      126,586 |

The npm archive was 272,689 bytes, up from 271,162 on the starting branch. YGCC was 153,413 bytes and binance-api-node was 124,401. Unpacked, Pairlens was 826,039 bytes, the smallest of the weekly clients. npm package sizes exclude dependencies.

Compared with 0.2.3, all 210 minified page builds were smaller. Gzip shrank in 186 and Brotli in 155. Each of 630 measurements stayed within 2%. The closest was Binance Futures in Bun with Brotli at 34,458 versus 33,798 bytes, up 1.953%. The aggregate trading import grew from 146,712 to 146,960 gzip bytes. All live prices shrank from 60,704 to 59,892 gzip bytes. The cap allows some growth, so an across-the-board size win would be inaccurate.

## Environment and verification

The runs used Chromium 156.0.8078.79, Playwright 1.62.0, Node 24.22.3, Bun 1.5.0, npm 11.19.1, Linux x64 and a Xeon Platinum 8573C. The weekly clients were CCXT 4.6.0, YGCC 2.9.1, binance 3.9.0 with two signing modes, @binance/spot 35.0.3 and binance-api-node 0.13.11. The futures browser comparison also used safe-cex 8.6.7 and fast-trading-api 1.10.2. See [the reproduction guide](benchmark.md) for the rotation, CPU workloads, package checks and browser build commands.

Both the source suite and the installed package passed 1,802 tests across 71 files. All 19 benchmark tests and four Chromium scorer tests passed. Formatting, type checking, the package build, package lint and consumer smoke checks passed. Node 22 and 24 preserved 29 entry points, 66 runtime exports and their arities. The exchange adapter type gained optional cancellation hooks. Request checks included 24,576 unchanged Binance request descriptions and signatures per Node version, plus new cancellation fixtures.

These measurements cover local work with dummy credentials and offline replies. They do not measure exchange matching, live fills, actual network round trips or every library in the market. Production use still depends on venue behavior, rate limits and connection quality.
