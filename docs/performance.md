# Fast Exchange Connectors compared with main

The [follow-up order latency report](order-latency.md) covers the next round of changes, including p95 and p99 comparisons with Binance clients.

**The book stream recovered its earlier 3.3% slowdown.** On the same OKX recording, CPU time per frame fell by 9.3% for live prices and 4.2% for the full trading client compared with 0.2.3. Placing a market order by name took 74.3% less CPU time, and all 42 exchange pages got smaller across five browser builds.

**Merge recommendation.** Go after the usual review and required CI checks. The branch passed the offline compatibility checks and two [live runs on GitHub Actions](https://github.com/Pairlens/fast-exchange-connectors/actions/runs/53068871558) with no failures. No live private orders were placed. The [comparison with CCXT and two Binance SDKs](competition.md) explains why the results do not support a universal speed claim.

We compared `main` at `b0d5018` with the branch runtime at `114a4bd` using the harness at `c235e4e`. The built JavaScript and declarations from main matched the published 0.2.3 package byte for byte. The OKX and Binance comparisons used the same JavaScript as the final build for every module they exercised. A final change affected only Kraken account formatting. Package checks and the signed Kraken tests used the final build. The comparisons use local processing time. They exclude exchange response time, internet delays and real trading.

## Market operations

The first table uses Node 24.22.3 on Linux x64 with an Intel Xeon Platinum 8573C. Each time is in microseconds per operation or per batch named in the row. The change is in CPU time, so lower is better. The orders use the public OKX paper account API with local replies. Each exchange starts with 2,000 listed markets in this benchmark.

| Operation                      |  Main, µs | Branch, µs | Paired change | Range of changes |
| ------------------------------ | --------: | ---------: | ------------: | ---------------: |
| Place market order by name     |    87.674 |     23.033 |        -74.3% | -76.4% to -74.0% |
| Place market order by market   |    33.902 |     22.611 |        -33.6% | -34.4% to -31.9% |
| Cancel by exchange id          |    80.812 |     20.778 |        -74.8% | -75.2% to -74.3% |
| Check order by name            |    52.926 |      2.274 |        -95.6% | -95.8% to -95.3% |
| Market lookup among 2,000      |    24.461 |      0.474 |        -98.1% | -98.1% to -98.0% |
| Place with new IDs at capacity |    70.749 |     28.055 |        -58.3% | -60.4% to -51.8% |
| Fetch 2,000 tickers            | 9,240.833 |  6,405.792 |        -29.7% | -32.1% to -29.7% |
| Ticker frame to listener       |     7.532 |      6.066 |        -19.0% | -20.3% to -18.2% |
| Book frame to listener         |     8.074 |      7.801 |         -4.2% |   -4.9% to -3.6% |

If you have a `Market`, you can pass it directly. The connector also remembers up to eight exact name matches per market list, then builds an index for additional names or spelling differences. The order tests use decimal validation, request signing, reply handling and the normal limit on remembered order IDs.

<details>
<summary>Show the rest of the CPU measurements.</summary>

| Operation                         |    Main, µs | Branch, µs | Paired change | Range of changes |
| --------------------------------- | ----------: | ---------: | ------------: | ---------------: |
| New exchange and 1 named lookup   |      70.556 |     31.969 |        -55.1% | -58.5% to -41.3% |
| New exchange and 2 named lookups  |      86.294 |     33.815 |        -61.6% | -62.0% to -60.5% |
| Check order by market             |       4.644 |      1.993 |        -55.2% | -55.7% to -54.9% |
| Apply 1,000 order updates         |  17,771.500 |  2,655.850 |        -85.0% | -85.1% to -83.1% |
| Apply 1,000 updates with 20 stops |  17,520.500 |  2,996.056 |        -83.2% | -83.5% to -82.6% |
| Apply 4,000 open orders           | 185,716.000 | 14,648.000 |        -91.9% | -92.6% to -91.8% |
| Revise 1,000 existing orders      |  14,470.375 |  4,461.333 |        -68.2% | -70.0% to -67.9% |
| Apply 100 successive fills        |  19,462.500 |    631.854 |        -96.6% | -96.8% to -96.2% |
| Add one trade                     |       1.396 |      0.307 |        -77.9% | -79.0% to -77.5% |
| Update one hour in 18,000 minutes |     558.950 |      3.132 |        -99.4% | -99.5% to -99.4% |
| Snapshot, 400 per side            |      50.811 |      4.716 |        -91.5% | -91.6% to -90.8% |
| Insert/delete and read, 400       |       1.728 |      0.856 |        -50.0% | -53.9% to -49.9% |
| Snapshot, 20000 per side          |   3,051.800 |    296.540 |        -90.0% | -90.7% to -89.2% |
| Insert/delete and read, 20000     |      28.005 |      0.658 |        -97.9% | -98.0% to -97.7% |
| Read 300 bars in pages of 300     |       8.334 |      2.500 |        -69.6% | -73.3% to -69.4% |
| Read 30000 bars in pages of 300   |  42,706.250 |    758.632 |        -98.5% | -98.6% to -98.3% |
| Read 300 bars, newest first       |      13.537 |      4.146 |        -68.9% | -69.0% to -67.6% |
| Admit a burst of 128 requests     |      69.346 |     50.469 |        -26.0% | -33.7% to -25.7% |
| Resolve 500 cached outcomes       |     115.207 |     32.412 |        -72.6% | -74.6% to -71.9% |

</details>

### How the comparisons work

The benchmark places the two builds in the same process, alternates which one runs first and measures the calling thread with `process.threadCpuUsage()`. Three fresh processes ran each suite. The second launch reversed the inputs. Each process took four warmups and 15 paired samples per task, or 25 pairs in the dedicated live prices run. Each sample ran for at least 300 ms of CPU time for frames and 100 ms for other operations.

The tables report the median of the three process medians. To calculate the change, we first divide the two timings in each pair, then take the median within each process and finally across processes. Reverse runs are expressed in the same direction. Changes use the percentages printed by the harness. Dividing the two time columns can give a different result. Ranges give the smallest and largest paired changes across launches. The host was shared and other checks ran concurrently on separate CPU sets. Small differences can vary with scheduling and garbage collection.

## Books and live prices

The OKX test replays 40 recorded messages in order and includes parsing, updating the book, taking a view and calling a listener. The full trading run uses a unit contract. The dedicated live prices run uses the same recording and the lighter import.

| Operation          | Main, µs | Branch, µs | Paired change | Range of changes |
| ------------------ | -------: | ---------: | ------------: | ---------------: |
| Full trading book  |    8.074 |      7.801 |         -4.2% |   -4.9% to -3.6% |
| Live prices book   |    7.777 |      7.311 |         -9.3% |  -11.3% to -4.3% |
| Live prices ticker |    7.387 |      5.799 |        -20.9% | -21.1% to -20.8% |

Against `f994ba7`, the earlier branch with the reported regression, the live prices book changed by -2.2% across three runs (-2.6% to -1.3%). A separate run giving each contract a synthetic size of 0.01 coins measured -18.0% relative to main. It exercises conversion to coin amounts on every update.

### Recorded books on ten exchanges

The same 315 messages produced 292 matching views on the same updates, including the prices and sizes on both sides. Acknowledgments and checksums can take work without delivering a view. HTX uses gzip and the Hyperliquid recording includes compressed updates. Each feed uses a unit contract. Four recorded frames give limited evidence for Gate even when replayed many times.

| Exchange    | Messages | Views | Main, µs | Branch, µs | Paired change | Range of changes |
| ----------- | -------: | ----: | -------: | ---------: | ------------: | ---------------: |
| bitfinex    |       72 |    53 |    9.075 |      6.499 |        -25.2% | -29.4% to -23.4% |
| bitget      |       24 |    24 |    9.568 |      8.631 |        -10.4% | -12.5% to -10.3% |
| bybit       |       16 |    16 |   19.163 |     17.734 |         -8.1% |   -9.6% to -6.9% |
| coinbase    |       17 |    17 |    4.052 |      3.898 |         -4.9% |  -4.9% to +14.8% |
| cryptocom   |       24 |    23 |    6.017 |      5.749 |         -3.1% |   -5.9% to -1.7% |
| gate        |        4 |     4 |   16.821 |     14.776 |        -11.9% |  -15.5% to -8.8% |
| htx         |       36 |    36 |   35.233 |     28.465 |        -17.6% | -19.2% to -17.3% |
| hyperliquid |       51 |    48 |   26.394 |     21.366 |        -16.7% | -18.8% to -16.2% |
| kraken      |       31 |    31 |    7.334 |      6.511 |        -11.0% |  -11.3% to -9.2% |
| okx         |       40 |    40 |    5.531 |      5.303 |         -6.3% |   -9.7% to -5.0% |

The median change favored the branch on all ten feeds. Coinbase varied most, from 4.9% less CPU time to 14.8% more in one run. We cannot promise a speedup for every exchange.

We also replayed one million updates per build for each of two OKX scenarios, live prices and full trading with fractional contracts. Each scenario delivered 22,250,000 callbacks while listeners joined and left. Each used one socket and one subscription. After forced garbage collection no sampled old snapshots or released listeners remained reachable.

### Browser measurements

Headless Chromium 156 ran minified OKX bundles offline. It checked the histories and paper order replies, then timed 17 alternating pairs of at least 120 ms after four warmups in each of three processes. These figures measure elapsed time in the browser, which is more sensitive to other work on the host.

| Operation          | Main, µs | Branch, µs | Paired change | Range of changes |
| ------------------ | -------: | ---------: | ------------: | ---------------: |
| Live prices book   |    8.542 |      8.382 |         -7.6% |   -9.6% to -2.1% |
| Live prices ticker |    8.611 |      6.005 |        -29.9% | -30.2% to -28.3% |
| Trading book       |    8.799 |      8.306 |         -7.7% |  -10.1% to -7.5% |
| Market order       |  161.000 |     45.429 |        -71.1% | -72.6% to -69.5% |
| Cancel             |  117.687 |     35.444 |        -69.5% | -73.4% to -64.2% |

### Signed requests and socket orders

These additional checks used one process and 15 pairs per row. They exercise more exchanges and have less replication than the main comparison. The new account case includes opening and closing an account for each operation. The socket case uses an already authenticated connection with synthetic responses. All credentials were dummy values.

| Scenario       | Operation                          | Main, µs | Branch, µs | Paired change |
| -------------- | ---------------------------------- | -------: | ---------: | ------------: |
| Reused account | kraken place                       |   53.052 |     32.381 |        -41.7% |
| Reused account | kraken cancel                      |   41.347 |     25.031 |        -41.1% |
| Reused account | kraken balances                    |   54.179 |     29.254 |        -45.0% |
| Reused account | bitfinex place                     |   67.079 |     36.791 |        -44.3% |
| Reused account | bitfinex cancel                    |   43.381 |     26.159 |        -38.1% |
| Reused account | bitfinex balances                  |   44.810 |     26.271 |        -41.6% |
| New account    | kraken place on a new account      |   69.706 |     48.153 |        -27.9% |
| New account    | kraken cancel on a new account     |   53.205 |     37.881 |        -30.2% |
| New account    | kraken balances on a new account   |   62.550 |     42.863 |        -33.5% |
| New account    | bitfinex place on a new account    |   71.821 |     47.623 |        -32.1% |
| New account    | bitfinex cancel on a new account   |   47.938 |     35.860 |        -22.7% |
| New account    | bitfinex balances on a new account |   46.982 |     37.361 |        -19.3% |
| Open socket    | bitvavo place on an open socket    |   24.279 |     20.627 |        -17.4% |
| Open socket    | bitvavo cancel on an open socket   |    9.246 |      8.468 |        -10.1% |
| Open socket    | cryptocom place on an open socket  |   16.357 |     11.858 |        -26.9% |
| Open socket    | cryptocom cancel on an open socket |    9.817 |      9.326 |        -14.5% |

## Retained memory

These are approximate bytes per instance after forcing garbage collection twice, including heap and array buffers. Each launch used the median of five measurements per build. The queue test keeps the queue alive after its caller lets go of a synthetic response with 1,000 rows. The earlier queue retained the last response.

| Instance                           | Main, bytes | Branch, bytes | Change |
| ---------------------------------- | ----------: | ------------: | -----: |
| Idle account                       |       7,135 |         4,424 | -38.0% |
| Account after one cancellation     |       7,177 |         6,086 | -15.2% |
| Account after one order            |       7,165 |         6,641 |  -7.3% |
| Watching orders                    |      10,999 |         7,651 | -30.4% |
| Watching after one order           |      11,613 |        10,475 |  -9.8% |
| 1,000 open orders                  |     754,079 |       399,348 | -47.0% |
| 1,000 orders with one fill each    |     802,515 |       701,574 | -12.6% |
| Book, 400 per side                 |      15,826 |        13,488 | -14.8% |
| Book, 20000 per side               |     369,913 |       328,724 | -11.1% |
| Idle socket session                |         532 |           436 | -18.0% |
| Socket session with one key        |       1,077 |           726 | -32.6% |
| Signed read queue after 1,000 rows |      64,371 |           321 | -99.5% |

**Signing trades some memory for time.** In an isolated test of 768 keys per venue over five rounds, the branch retained about 1,631 to 1,866 bytes of signing state per active key after two signatures. Main retained almost none in this test. Reusing the prepared state saves work on later requests. The cache is keyed by the key object. The test retired the keys and verified collection. This isolated figure is already reflected where applicable in the account measurements. Do not add it a second time.

## Downloads on a website

Use `createMarketReader` with a prices import for requests alone, `createExchange` with a prices import for live data, or the full exchange for an account. Kraken spot tickers need a live connection. The following OKX sizes are bytes of JavaScript from installed packages, minified with esbuild 0.28.2 and compressed at Node's default settings. The reader is new in this branch.

| Page         | Version | Minified |   gzip | Brotli |
| ------------ | ------- | -------: | -----: | -----: |
| Reader       | Branch  |   26,995 | 11,930 | 10,866 |
| Live prices  | Main    |   55,132 | 21,215 | 19,232 |
| Live prices  | Branch  |   48,892 | 20,680 | 18,781 |
| Full trading | Main    |  100,385 | 38,602 | 34,665 |
| Full trading | Branch  |   93,473 | 38,212 | 34,452 |

The npm archive went from 326,450 to 252,197 bytes (22.7% smaller). Unpacked size fell from 1,119,472 to 869,500 bytes. Importing all 29 entry points together went from 401,947 to 392,624 bytes minified, 147,651 to 146,158 bytes with gzip and 122,532 to 121,885 bytes with Brotli. The build keeps the declaration documentation and adds no runtime dependency.

### Browser coverage

All 21 live prices imports and all 21 full trading imports shrank with each of five toolchains, before compression, with gzip and with Brotli. We compared the same entry code using the installed branch and 0.2.3 packages. We retained the original release measurements for the four standard toolchains. We also built both versions with Vite 7 using Rollup 4.71.1. The table gives the smallest saving in bytes among 42 pages, separately for each column. The smallest margin is only 3 Brotli bytes. Changes to tool versions or surrounding application code can change that result.

| Builder         | Minified | gzip | Brotli | Narrowest Brotli margin |
| --------------- | -------: | ---: | -----: | ----------------------: |
| esbuild 0.28.2  |    5,795 |  371 |    213 |                     okx |
| Bun 1.5.0       |    6,022 |  364 |    208 |                   upbit |
| Vite 8.4.6      |    5,600 |  251 |      9 |                coinbase |
| webpack 5.114.5 |    5,726 |   72 |      3 |                  kraken |
| Vite 7.3.8      |    6,001 |  425 |    201 |                  kraken |

<details>
<summary>Show Brotli sizes for each exchange in esbuild.</summary>

| Exchange       | Live prices | Saved | Trading | Saved |
| -------------- | ----------: | ----: | ------: | ----: |
| binance        |      17,989 |   452 |  32,848 |   482 |
| binanceFutures |      18,310 |   378 |  33,472 |   349 |
| bitfinex       |      18,302 |   394 |  34,809 |   252 |
| bitget         |      18,143 |   356 |  34,539 |   218 |
| bitvavo        |      17,970 |   321 |  32,632 |   336 |
| bybit          |      18,437 |   359 |  33,627 |   239 |
| bybitFutures   |      18,776 |   447 |  33,887 |   341 |
| coinbase       |      17,978 |   431 |  49,582 |   444 |
| cryptocom      |      17,882 |   435 |  32,958 |   267 |
| gate           |      17,886 |   432 |  34,366 |   219 |
| htx            |      19,710 |   474 |  36,899 |   379 |
| hyperliquid    |      19,191 |   472 |  48,342 |   416 |
| kalshi         |      20,001 |   488 |  44,338 |   409 |
| kraken         |      18,647 |   391 |  35,622 |   242 |
| krakenFutures  |      18,909 |   470 |  35,774 |   295 |
| kucoin         |      18,877 |   382 |  35,742 |   278 |
| kucoinFutures  |      19,263 |   440 |  36,003 |   274 |
| mexc           |      18,522 |   432 |  33,181 |   283 |
| okx            |      18,781 |   451 |  34,452 |   213 |
| polymarket     |      20,697 |   511 |  52,963 |   415 |
| upbit          |      17,661 |   471 |  33,554 |   230 |

</details>

## Correctness and release checks

A fresh checkout passed formatting, both type checks, the source suite, the build, strict package lint and the installed package smoke test. Both the TypeScript source and installed JavaScript passed **1,734 tests and 11,760 assertions each**. Rebuilding from that checkout produced identical JavaScript and declarations.

- All 29 entry points loaded. No earlier exported name or public prototype member was missing. The six README examples compiled with TypeScript 5, 6 and 7. A separate check compared the public shapes with main and the earlier branch in 710 TypeScript assignments after omitting nominal private fields.
- All 168 bundles from esbuild, Bun, Vite 8 and webpack opened in offline Chromium. Each matched the previous public methods and advertised capabilities, changed region, switched back and closed without making a network request.
- In 20,000 simulated order validations, the same 6,895 were accepted and the same 13,105 refused. We also checked 97,194 signed requests and 44,352 independently calculated authentication outputs on Node and Bun. The comparison used mock accounts. No live private orders were submitted.
- Regression tests cover preserving earlier book views, precision and order IDs, key retirement, delivery during reconnection and listener cleanup after exceptions. The standalone `SocketSession`, `WakeMonitor` and `CandleBuffer` helpers now use native private fields. Use the original instance as the receiver. Calling methods through an unbound JavaScript proxy can throw where it previously worked.

These checks establish coverage of the documented API and the recorded scenarios. They cannot establish equivalence for every possible message or account.

### Public exchange checks

**Two runs on GitHub Actions had zero failures.** A temporary read-only workflow ran the existing nightly suite on the branch at `b9f35a6` without notifications or issue updates. The [first run](https://github.com/Pairlens/fast-exchange-connectors/actions/runs/53068871558/attempts/1) had 265 confirmed and 4 quiet. The [repeat](https://github.com/Pairlens/fast-exchange-connectors/actions/runs/53068871558/attempts/2) had 265 confirmed and 4 quiet. Across the two runs, 266 of 269 distinct checks confirmed the expected behavior at least once. Candle feeds stayed quiet on both runs for Kalshi, Upbit Thailand and Upbit Singapore. A quiet period means there was too little activity to make the check conclusive. The [scheduled run on main](https://github.com/Pairlens/fast-exchange-connectors/actions/runs/52974449844) also succeeded.

The nightly suite covers 23 configurations. It uses Binance's public data service for spot and its test network for futures. It omits Bybit because of regional restrictions on GitHub runners. We separately checked Bybit spot and futures markets, ticker, book, trades and candles using its public API. All ten reads passed on both versions. For Bybit streams, we replayed recorded spot and futures books. We made no private requests to live exchanges.

<details>
<summary>Show public checks on GitHub Actions by configuration.</summary>

| Configuration      | First confirmed | First quiet | Repeat confirmed | Repeat quiet |
| ------------------ | --------------: | ----------: | ---------------: | -----------: |
| binance            |              11 |           0 |               11 |            0 |
| binance in the US  |              11 |           0 |               11 |            0 |
| binance-futures    |              14 |           0 |               14 |            0 |
| bitfinex           |              10 |           1 |               11 |            0 |
| bitget             |              11 |           0 |               11 |            0 |
| bitvavo            |              11 |           0 |               11 |            0 |
| coinbase           |              11 |           0 |               11 |            0 |
| cryptocom          |              11 |           0 |               11 |            0 |
| gate               |              11 |           0 |               11 |            0 |
| htx                |              11 |           0 |               11 |            0 |
| hyperliquid        |              14 |           0 |               14 |            0 |
| kalshi             |              10 |           1 |               10 |            1 |
| kraken             |              11 |           0 |               11 |            0 |
| kraken-futures     |              15 |           0 |               15 |            0 |
| kucoin             |              11 |           0 |               11 |            0 |
| kucoin-futures     |              15 |           0 |               15 |            0 |
| mexc               |               9 |           0 |                9 |            0 |
| okx                |              11 |           0 |               11 |            0 |
| okx, futures       |              15 |           0 |               15 |            0 |
| polymarket         |              11 |           0 |               11 |            0 |
| upbit              |              11 |           0 |               10 |            1 |
| upbit in Singapore |              10 |           1 |               10 |            1 |
| upbit in Thailand  |              10 |           1 |               10 |            1 |
| Total              |             265 |           4 |              265 |            4 |

</details>

### Local network comparison

The read-only nightly suite returned **identical results for all 269 checks** on main and the branch. Each had 191 passes, 5 quiet periods and 73 failures after a retry with a one-second wait. The branch ran twice with the same failure count. The failures were 18 candle streams, 18 reconnects, 17 book streams, 12 ticker streams, 6 trade streams and the two Kraken ticker reads that require a live connection. Direct WebSocket attempts to Kraken, OKX and Upbit also failed outside the connectors. This is consistent with network limitations and does not establish that the feeds work.

The table includes the ten Bybit checks. Regional and derivatives configurations have separate rows.

<details>
<summary>Show matching local outcomes by exchange and configuration.</summary>

| Configuration      | Passed | Quiet | Failed |
| ------------------ | -----: | ----: | -----: |
| binance            |     10 |     0 |      1 |
| binance in the US  |     10 |     0 |      1 |
| binance-futures    |     13 |     0 |      1 |
| bitfinex           |      6 |     0 |      5 |
| bitget             |      7 |     0 |      4 |
| bitvavo            |      8 |     0 |      3 |
| bybit              |      5 |     0 |      0 |
| bybitFutures       |      5 |     0 |      0 |
| coinbase           |      6 |     0 |      5 |
| cryptocom          |      6 |     0 |      5 |
| gate               |      8 |     0 |      3 |
| htx                |      7 |     0 |      4 |
| hyperliquid        |      9 |     0 |      5 |
| kalshi             |     10 |     1 |      0 |
| kraken             |      4 |     0 |      7 |
| kraken-futures     |     10 |     0 |      5 |
| kucoin             |      8 |     0 |      3 |
| kucoin-futures     |     12 |     0 |      3 |
| mexc               |      6 |     0 |      3 |
| okx                |      8 |     0 |      3 |
| okx, futures       |     12 |     0 |      3 |
| polymarket         |     10 |     1 |      0 |
| upbit              |      7 |     1 |      3 |
| upbit in Singapore |      7 |     1 |      3 |
| upbit in Thailand  |      7 |     1 |      3 |
| Total              |    201 |     5 |     73 |

</details>

Use `bun run nightly` to repeat the public checks on a host with exchange WebSocket access. The temporary workflow was removed after verification.

## Repeat the comparison

Use the Bun version in `package.json` and the same Node version for both builds. Run the benchmark with other work paused. On a Node release without `process.threadCpuUsage`, the script reports wall time instead.

```bash
bun install --frozen-lockfile
bun run build
bun run bench
bun run smoke
```

The single-build benchmark takes seven samples after two warmups. Each sample covers at least 300 ms for streaming frames and 40 ms for other operations.

For a paired comparison, install the published release in a separate directory or use another checkout's built `dist` directory. The first path is the reference.

```bash
npm install --prefix ../previous --ignore-scripts --no-save @pairlens/fast-exchange-connectors@0.2.3
previous=../previous/node_modules/@pairlens/fast-exchange-connectors/dist
node --expose-gc scripts/bench.mjs "$previous" dist
node scripts/bench.mjs --frames "$previous" dist
node scripts/bench.mjs --books "$previous" dist
node scripts/bench.mjs --contracts "$previous" dist
node scripts/bench.mjs --signed "$previous" dist
node scripts/bench.mjs --fresh-account "$previous" dist
node scripts/bench.mjs --socket-orders "$previous" dist
bun scripts/bench.mjs --frames "$previous" dist
bun run smoke --test-built "$previous"
```

The benchmark runs offline. The smoke test packs the library, installs it in a clean project and checks all entry points, declarations and README examples with TypeScript 5, 6 and 7. It checks the OKX sizes against 0.2.3 and rejects account or signing code in the public imports and live connection code in the reader. Giving it the earlier build also checks every live prices and trading import and all entry points together. Each must be smaller on all three size measures. With `--test-built`, the full test suite runs against the installed JavaScript. CI does both checks against the published 0.2.3 package. Only entry points shared by both versions count towards the size comparison.

Use `--frames` for OKX books and tickers alone and `--books` for the ten book recordings. The script compares the prices, sizes and delivery order on both sides before timing the messages. On each pass it checks the number of views delivered. Switch the order of the two paths to reverse a comparison.

For the comparison across bundlers, run either of these commands.

```bash
bun run bench:sites okx
bun run bench:sites
```

The first checks the two OKX pages. The second checks every exchange. The script installs 0.2.3, the locally packed package and the build tools in separate temporary directories. It builds each page with esbuild, Bun, Vite and webpack in production mode. It fails if any minified, gzip or Brotli size reaches or exceeds the published version. The full run takes several minutes and needs access to npm.

To time the minified code in Chromium, put the optional tools in a separate directory. Set `CHROMIUM_PATH` to an installed Chromium executable. If Playwright already has a browser, omit that variable.

```bash
npm install --prefix ../web-tools --ignore-scripts --no-save esbuild@0.28.2 playwright@1.62.1
CHROMIUM_PATH=/usr/bin/chromium node scripts/bench-browser.mjs "$previous" dist ../web-tools
```

The browser runs offline. The script compares the book history, ticker and paper order replies before it reports timings. To reverse the order for another run, swap the first two paths.
