# Measuring the connectors

If you already have a `Market`, pass it to the next order. When you use names, the connector remembers up to eight exact matches per market list. A ninth distinct name or a miss on the exact spelling builds an index. A new list gets its own index.

## What a page downloads

Choose the smallest import that does what the page needs. Use `createMarketReader` for public requests alone, `createExchange` with a prices import for live data, and the full exchange for an account. Kraken spot tickers need a live connection.

The examples below use OKX. The smoke test bundles the installed package with esbuild 0.28.2 as minified ES modules, then measures the JavaScript in bytes with Node's default gzip and Brotli settings. The reference is the published 0.2.3 package.

| Code on the page                | Version    | Minified |   gzip | Brotli |
| ------------------------------- | ---------- | -------: | -----: | -----: |
| `createMarketReader(okxPrices)` | This build |   27,141 | 11,943 | 10,905 |
| `createExchange(okxPrices)`     | 0.2.3      |   55,132 | 21,215 | 19,232 |
| `createExchange(okxPrices)`     | This build |   48,943 | 20,770 | 18,890 |
| `createExchange(okx)`           | 0.2.3      |  100,385 | 38,602 | 34,665 |
| `createExchange(okx)`           | This build |   93,667 | 38,267 | 34,478 |

The reader is new. With Brotli it saves 42% over this build's live prices import. Live prices and trading both keep subscriptions and automatic recovery. Compared with the earlier build at `f994ba7`, the live prices page saves 1,112 Brotli bytes and the trading page saves 1,064.

All 21 live prices imports and 21 trading imports shrank on all three measures. With esbuild, Brotli savings against 0.2.3 ranged from 258 to 434 bytes for live prices and from 159 to 395 bytes for trading. We also checked all 42 pages with gzip levels 1 through 9 and Brotli levels 1 through 11. All 840 compressed files were smaller than 0.2.3.

Compared with `f994ba7`, all 21 request-only readers shrank on all three measures too. With Brotli they saved 289 to 407 bytes. None included account, signing or live connection code.

<details>
<summary>Compare Brotli sizes for every exchange.</summary>

Each row shows bytes in this build and bytes saved compared with 0.2.3. For live prices, use the corresponding prices import, such as `binancePrices`.

| Exchange         | Live prices | Saved | Trading | Saved |
| ---------------- | ----------: | ----: | ------: | ----: |
| `binance`        |      18,097 |   344 |  33,005 |   325 |
| `binanceFutures` |      18,349 |   339 |  33,547 |   274 |
| `bitfinex`       |      18,357 |   339 |  34,700 |   361 |
| `bitget`         |      18,173 |   326 |  34,598 |   159 |
| `bitvavo`        |      18,033 |   258 |  32,656 |   312 |
| `bybit`          |      18,537 |   259 |  33,682 |   184 |
| `bybitFutures`   |      18,892 |   331 |  33,958 |   270 |
| `coinbase`       |      18,087 |   322 |  49,651 |   375 |
| `cryptocom`      |      17,967 |   350 |  33,023 |   202 |
| `gate`           |      17,960 |   358 |  34,301 |   284 |
| `htx`            |      19,778 |   406 |  37,022 |   256 |
| `hyperliquid`    |      19,286 |   377 |  48,366 |   392 |
| `kalshi`         |      20,060 |   429 |  44,352 |   395 |
| `kraken`         |      18,741 |   297 |  35,620 |   244 |
| `krakenFutures`  |      19,041 |   338 |  35,720 |   349 |
| `kucoin`         |      18,906 |   353 |  35,732 |   288 |
| `kucoinFutures`  |      19,406 |   297 |  36,064 |   213 |
| `mexc`           |      18,637 |   317 |  33,235 |   229 |
| `okx`            |      18,890 |   342 |  34,478 |   187 |
| `polymarket`     |      20,779 |   429 |  53,015 |   363 |
| `upbit`          |      17,698 |   434 |  33,512 |   272 |

</details>

A page importing all 29 entry points together went from 122,532 to 121,376 bytes with Brotli. The npm archive went from 326,450 to 251,310 bytes, or from 1,119,472 to 868,756 bytes unpacked. Type declarations keep the documentation. The build folds constants and removes unused code in each JavaScript module, keeping the hints that let bundlers drop unused accounts. It adds no runtime dependency.

### Other browser builds

We installed each version in its own project. The `bench:sites` script builds the same 42 pages with esbuild, Bun, Vite 8 and webpack. We also built them with Vite 7 using Rollup 4.71.1 and esbuild 0.28.2. All 210 builds shrank before compression, with gzip and with Brotli. The table shows Brotli sizes in bytes for OKX.

| Bundler         | Live prices in 0.2.3 | Live prices now | Trading in 0.2.3 | Trading now |
| --------------- | -------------------: | --------------: | ---------------: | ----------: |
| esbuild 0.28.2  |               19,232 |          18,890 |           34,665 |      34,478 |
| Bun 1.5.0       |               19,238 |          18,886 |           34,695 |      34,486 |
| Vite 7.3.8      |               19,432 |          18,998 |           34,869 |      34,705 |
| Vite 8.4.6      |               18,203 |          17,881 |           32,723 |      32,702 |
| webpack 5.114.5 |               18,233 |          17,881 |           32,815 |      32,772 |

The narrowest Brotli saving was 11 bytes for `kraken` in webpack. The surrounding app, bundler version and compression settings can change these small differences.

In offline Chromium 156 we also opened the 168 pages built using the four tools in `bench:sites`. Each connector had the same methods and capabilities as in 0.2.3, both before and after a region change. We switched back and closed each one.

## CPU time per operation

We measured the main thread in microseconds on Node 24.22.3, running Linux on an Intel Xeon Platinum 8573C. The script alternates which build runs first. It warms up each build four times and records 15 pairs of samples, each at least 300 ms for streaming frames and 100 ms for other operations. Each run reports median times and the median percentage change within pairs. We repeated the run in three fresh processes, reversing the input order for the middle run. The table shows the median of those three results for each column. The percentages can differ from the change between the time columns.

| Operation                                            |  0.2.3 (µs) | This build (µs) | Paired CPU change |
| ---------------------------------------------------- | ----------: | --------------: | ----------------: |
| Open a connector and look up one pair                |     174.887 |         135.161 |            -37.3% |
| Open a connector and look up two pairs               |     161.405 |         111.316 |            -30.5% |
| Resolve a name among 2,000 markets                   |      31.102 |           0.701 |            -97.8% |
| Check an order by name                               |      70.479 |           4.406 |            -94.2% |
| Place a market order by name                         |     145.186 |          48.277 |            -69.7% |
| Check an order with a Market object                  |       6.395 |           3.375 |            -46.0% |
| Place a market order with a Market object            |      66.924 |          49.402 |            -28.7% |
| Cancel by exchange order ID                          |     126.910 |          39.003 |            -69.8% |
| Place a market order with new IDs after 5,000 orders |     120.148 |          57.650 |            -49.4% |
| Decode and normalize 2,000 tickers                   |  15,068.250 |      10,868.583 |            -26.8% |
| Deliver a recorded ticker frame                      |       9.900 |           8.439 |            -20.1% |
| Deliver a recorded book frame                        |      10.904 |          10.113 |             -7.7% |
| Apply 1,000 order updates                            |  24,737.875 |       3,590.031 |            -85.7% |
| Apply 1,000 updates with 20 stops                    |  26,298.000 |       4,178.750 |            -83.9% |
| Apply 4,000 open orders                              | 299,453.000 |      24,324.800 |            -91.8% |
| Revise 1,000 existing orders                         |  27,294.250 |       8,580.667 |            -68.2% |
| Apply 100 successive fills                           |  27,487.250 |       1,033.990 |            -96.2% |
| Add a trade to the recent list                       |       3.151 |           0.572 |            -81.5% |
| Update an hourly chart from 18,000 minute candles    |   1,056.225 |           4.399 |            -99.6% |
| Load 400 levels per side                             |     106.001 |           7.668 |            -92.1% |
| Update the best bid and read a 400-level book        |       2.716 |           1.699 |            -38.1% |
| Load 20,000 levels per side                          |   5,621.280 |       1,147.980 |            -78.1% |
| Update the best bid and read a 20,000-level book     |      62.227 |           1.717 |            -97.3% |
| Assemble 300 candles                                 |      20.419 |           5.600 |            -71.1% |
| Assemble 30,000 candles in 100 pages                 | 107,982.000 |       1,405.500 |            -98.7% |

The order tests send OKX paper requests to an in-memory network with dummy credentials. They include validation, local signing and response handling. They exclude network delay, exchange processing and waiting for a real request budget. A named order uses the last of 2,000 spot markets. The lookup test cycles through all of them. The first two rows include creating and closing the connector with an existing market list.

The placement tests by name and by `Market` reuse the same client and exchange IDs. A third placement test fills the account's history first, then uses a `Market` and a fresh client ID and simulated exchange order number every time. The connector keeps its place in each index when forgetting old orders, so a busy account can skip entries it already removed.

Against the previous branch commit `f994ba7`, the median paired CPU savings over three runs were 22.2% for placing a market order by name, 15.5% with a `Market`, 47.5% with new IDs at capacity and 23.4% for cancelling an order.

Two medians were slower than `f994ba7` in the same comparison. Opening a connector for one lookup took 11.4% more CPU time and loading a snapshot of 20,000 levels on each side took 10.6% more. We measured both again in isolation, using 21 pairs of at least 420 ms per build in each of three fresh processes. The opening time was then 3.3% lower and the snapshot time was 1.2% higher. Both operations were faster than 0.2.3 in every run of the main comparison.

The 100 fills belong to one order, with an update after each fill. The synthetic book tests load ordered snapshots and alternate inserting and removing the best bid, reading up to 500 levels each time. The history test assembles already decoded pages. The hourly chart starts with 300 hours of one-minute candles. Each trade changes the last minute. We check the resulting hourly bar and its volume.

## What reaches a book listener

The frame tests replay recorded OKX messages from JSON text through the listener. Before timing, the script checks that the two builds deliver the same book after each of 40 frames. During timing it checks the number of deliveries. The socket now uses one topic registry to deliver frames and restore subscriptions. The JSON reader skips more of the message when checking for long integer IDs.

The `--frames` option replays the book through the live prices import on its own. It uses 25 pairs of at least 300 ms per build. We repeated the run in fresh processes, switching which path came first. We also compared directly with `f994ba7`, the earlier build where the recorded book took 3.3% more CPU time than 0.2.3. Negative values mean less time per frame.

| Runtime and import                 | Compared with | Runs | Median change |           Range |
| ---------------------------------- | ------------- | ---: | ------------: | --------------: |
| Node 24, trading                   | 0.2.3         |    3 |         -7.7% |  -8.5% to -5.0% |
| Node 24, live prices               | 0.2.3         |    3 |         -3.7% |  -6.2% to -3.7% |
| Bun 1.5.0, live prices (wall time) | 0.2.3         |    5 |         -6.6% | -10.2% to -4.7% |
| Node 24, trading                   | `f994ba7`     |    3 |         -1.8% |  -3.6% to -1.4% |
| Node 24, live prices               | `f994ba7`     |    3 |         -3.5% |  -4.6% to -3.1% |

To check whether load order mattered, we ran all three builds together in Node 24. We tried all six load orders for each import. Each process rotated the order of the builds over six warmups and 18 timed rounds. Median paired CPU savings against 0.2.3 were 7.4% for live prices and 5.3% for trading. Against `f994ba7` the savings were 1.9% and 3.7%.

We also ran the original benchmark from `f994ba7` unchanged, with seven short samples of at least 40 ms per operation after two warmups. We ran 18 fresh processes per build, using all six launch orders three times each. The median time per book frame was 12.839 µs for 0.2.3, 12.197 µs for `f994ba7` and 11.011 µs for this build. This build was faster than 0.2.3 in 13 of the 18 rounds. For small differences, prefer the longer paired samples.

In a single live prices run on each runtime, book delivery used 6.0% less CPU time than 0.2.3 on Node 22.24.0 and 5.6% less on Deno 2.9.10. We also checked that up to 64 listeners sharing a connection saw the same updates, including tests with contract sizes above and below one.

### Book delivery by exchange

The `--books` option replays ten recordings through the live prices imports. Each build delivered the same bids and asks on the same frames, with 292 views from 315 messages. Some messages acknowledge a subscription or carry a checksum. The time per frame counts all messages. The test replays HTX as gzip and keeps the compressed updates in the Hyperliquid recording. It uses a contract size of one for each feed.

The columns show median CPU time per frame in microseconds on Node 24, the median paired change over three runs and the range of those changes. Each run takes 15 alternating pairs after four warmups. Every sample covers at least 300 ms. The middle run reverses the order of the two builds. The OKX recording is the same one as above, measured here among the other feeds.

| Exchange      | Frames | Views | 0.2.3 (µs) | This build (µs) | Change |            Range |
| ------------- | -----: | ----: | ---------: | --------------: | -----: | ---------------: |
| `bitfinex`    |     72 |    53 |     24.025 |          16.450 | -28.4% | -33.2% to -24.0% |
| `bitget`      |     24 |    24 |     23.643 |          22.322 | -11.7% |  -12.7% to -7.2% |
| `bybit`       |     16 |    16 |     45.085 |          41.172 |  -9.8% |  -10.1% to -7.1% |
| `coinbase`    |     17 |    17 |     10.862 |           9.313 | -11.3% |  -15.2% to -4.3% |
| `cryptocom`   |     24 |    23 |     13.609 |          12.924 |  -6.1% |   -7.1% to -5.3% |
| `gate`        |      4 |     4 |     37.992 |          42.636 |  +2.7% |   -8.8% to +5.0% |
| `htx`         |     36 |    36 |     84.237 |          65.824 | -16.7% | -17.3% to -14.1% |
| `hyperliquid` |     51 |    48 |     67.037 |          52.952 | -20.0% | -23.5% to -11.2% |
| `kraken`      |     31 |    31 |     15.510 |          13.876 |  -9.3% |  -11.0% to -1.9% |
| `okx`         |     40 |    40 |     14.071 |          13.871 |  -9.9% |  -10.5% to -2.0% |

The shortest recording, four Gate frames, took 2.7% more CPU time at the median. The other nine recordings took less time. Longer recordings would give a better estimate for Gate.

### In the browser

We also bundled both versions as minified ES modules and replayed the same messages in headless Chromium 156 with the network offline. We compared the histories and order replies, then timed 17 alternating pairs of at least 120 ms per build after four warmups. We repeated this in nine browser processes, reversing the input order every other run.

Compared with 0.2.3 across the nine runs, median paired wall time for book delivery fell by 4.0% with live prices and 6.3% with trading. Placing an order by name took 65.0% less wall time and cancellation took 65.2% less. These figures measure the library on this machine. A live exchange adds its own latency.

The live prices results varied more than the trading results. Relative to 0.2.3 they ranged from 12.9% less time to 5.1% more time. Across nine more comparisons with `f994ba7`, book delivery took 0.8% more time for live prices and 2.5% less time for trading. On this machine the smaller changes are within the variation between runs.

## What stays in memory

These are approximate bytes per instance after forced garbage collection on Node. The script keeps several instances alive, divides the change in heap and array buffer usage by their count and reports the median of five rounds. The table shows the median across the same three runs. The instances share input messages and price levels. A book includes its current view of up to 500 levels per side. These figures exclude the rest of the application, the market list and peak temporary allocations.

| State held                       | 0.2.3 (bytes) | This build (bytes) |
| -------------------------------- | ------------: | -----------------: |
| Idle account                     |         7,135 |              4,519 |
| Account after one cancellation   |         7,175 |              6,188 |
| Account after one order          |         7,169 |              6,745 |
| Account watching orders          |        11,002 |              8,123 |
| Account watching after one order |        11,621 |             10,957 |
| 1,000 open orders                |       753,664 |            401,207 |
| 1,000 orders with one fill each  |       804,743 |            699,669 |
| Book with 400 levels per side    |        15,821 |             13,496 |
| Book with 20,000 levels per side |       369,914 |            328,733 |

The decoder now keeps its output buffer within the size limit as it grows. We summed the capacity of the output buffers for each recording. The 38 compressed Hyperliquid updates used 26,500 bytes in place of 39,000 and the 36 HTX messages used 31,764 bytes in place of 42,308. These totals count the buffers once per message. They do not measure peak memory or include text conversion.

For the accounts watching orders, the test uses one listed market and a simulated order feed without a network socket. It waits for the watch to go live before placing the paper order. In a separate check with six accounts per build, the indexes mapping 5,000 client and exchange order IDs retained about 1.90 MB per account in both versions after 29,700 simulated placements, including reused IDs.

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
