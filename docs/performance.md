# Measuring the connectors

If you already have a `Market`, pass it to the next order. When you use names, the connector remembers up to eight exact matches per market list. A ninth distinct name or a miss on the exact spelling builds an index. A new list gets its own index.

## What a page downloads

Choose the smallest import that does what the page needs. Use `createMarketReader` for public requests alone, `createExchange` with a prices import for live data, and the full exchange for an account. Kraken spot tickers need a live connection.

The examples below use OKX. The smoke test bundles the installed package with esbuild 0.28.2 as minified ES modules, then measures the JavaScript in bytes with Node's default gzip and Brotli settings. The reference is the published 0.2.3 package.

| Code on the page                | Version    | Minified |   gzip | Brotli |
| ------------------------------- | ---------- | -------: | -----: | -----: |
| `createMarketReader(okxPrices)` | This build |   27,931 | 12,235 | 11,196 |
| `createExchange(okxPrices)`     | 0.2.3      |   55,132 | 21,215 | 19,232 |
| `createExchange(okxPrices)`     | This build |   49,165 | 20,756 | 18,884 |
| `createExchange(okx)`           | 0.2.3      |  100,385 | 38,602 | 34,665 |
| `createExchange(okx)`           | This build |   93,888 | 38,266 | 34,445 |

The reader is new. With Brotli it saves 41% over this build's live prices import. Live prices and trading both keep subscriptions and automatic recovery. Compared with the earlier build at `f994ba7`, the live prices page saves 1,118 Brotli bytes and the trading page saves 1,097.

All 21 live prices imports and 21 trading imports shrank on all three measures. With esbuild, Brotli savings against 0.2.3 ranged from 238 to 393 bytes for live prices and from 92 to 414 bytes for trading. We also checked all 42 pages with gzip levels 1 through 9 and Brotli levels 1 through 11. All 840 compressed files were smaller than 0.2.3.

Compared with `f994ba7`, all 21 request-only readers shrank on all three measures too. With Brotli they saved 20 to 138 bytes. None included account, signing or live connection code.

<details>
<summary>Compare Brotli sizes for every exchange.</summary>

Each row shows bytes in this build and bytes saved compared with 0.2.3. For live prices, use the corresponding prices import, such as `binancePrices`.

| Exchange         | Live prices | Saved | Trading | Saved |
| ---------------- | ----------: | ----: | ------: | ----: |
| `binance`        |      18,106 |   335 |  33,053 |   277 |
| `binanceFutures` |      18,419 |   269 |  33,532 |   289 |
| `bitfinex`       |      18,308 |   388 |  34,650 |   411 |
| `bitget`         |      18,158 |   341 |  34,665 |    92 |
| `bitvavo`        |      18,053 |   238 |  32,688 |   280 |
| `bybit`          |      18,515 |   281 |  33,611 |   255 |
| `bybitFutures`   |      18,874 |   349 |  33,920 |   308 |
| `coinbase`       |      18,020 |   389 |  49,633 |   393 |
| `cryptocom`      |      17,959 |   358 |  33,008 |   217 |
| `gate`           |      17,930 |   388 |  34,299 |   286 |
| `htx`            |      19,852 |   332 |  37,083 |   195 |
| `hyperliquid`    |      19,318 |   345 |  48,439 |   319 |
| `kalshi`         |      20,122 |   367 |  44,394 |   353 |
| `kraken`         |      18,762 |   276 |  35,551 |   313 |
| `krakenFutures`  |      19,078 |   301 |  35,655 |   414 |
| `kucoin`         |      18,910 |   349 |  35,759 |   261 |
| `kucoinFutures`  |      19,382 |   321 |  36,024 |   253 |
| `mexc`           |      18,658 |   296 |  33,283 |   181 |
| `okx`            |      18,884 |   348 |  34,445 |   220 |
| `polymarket`     |      20,815 |   393 |  53,007 |   371 |
| `upbit`          |      17,756 |   376 |  33,487 |   297 |

</details>

A page importing all 29 entry points together went from 122,532 to 121,426 bytes with Brotli. The npm archive went from 326,450 to 250,945 bytes, or from 1,119,472 to 868,174 bytes unpacked. Type declarations keep the documentation. The build folds constants and removes unused code in each JavaScript module, keeping the hints that let bundlers drop unused accounts. It adds no runtime dependency.

### Other browser builds

We installed each version in its own project. The `bench:sites` script builds the same 42 pages with esbuild, Bun, Vite 8 and webpack. We also built them with Vite 7 using Rollup 4.71.1 and esbuild 0.28.2. All 210 builds shrank before compression, with gzip and with Brotli. The table shows Brotli sizes in bytes for OKX.

| Bundler         | Live prices in 0.2.3 | Live prices now | Trading in 0.2.3 | Trading now |
| --------------- | -------------------: | --------------: | ---------------: | ----------: |
| esbuild 0.28.2  |               19,232 |          18,884 |           34,665 |      34,445 |
| Bun 1.5.0       |               19,238 |          18,924 |           34,695 |      34,455 |
| Vite 7.3.8      |               19,432 |          18,999 |           34,869 |      34,625 |
| Vite 8.4.6      |               18,203 |          17,892 |           32,723 |      32,685 |
| webpack 5.114.5 |               18,233 |          17,870 |           32,815 |      32,765 |

The narrowest Brotli saving was 25 bytes for `upbit` in webpack. The surrounding app, bundler version and compression settings can change these small differences.

In offline Chromium 156 we also opened the 168 pages built using the four tools in `bench:sites`. Each connector had the same methods and capabilities as in 0.2.3, both before and after a region change. We switched back and closed each one.

## CPU time per operation

We measured the main thread in microseconds on Node 24.22.3, running Linux on an Intel Xeon Platinum 8573C. The script alternates which build runs first. It warms up each build four times and records 15 pairs of samples, each at least 300 ms for streaming frames and 100 ms for other operations. Each run reports median times and the median percentage change within pairs. We repeated the run in three fresh processes, reversing the input order for the middle run. The table shows the median of those three results for each column. The percentages can differ from the change between the time columns.

| Operation                                            |  0.2.3 (µs) | This build (µs) | Paired CPU change |
| ---------------------------------------------------- | ----------: | --------------: | ----------------: |
| Open a connector and look up one pair                |      57.778 |          37.048 |            -35.3% |
| Open a connector and look up two pairs               |      57.775 |          36.232 |            -40.2% |
| Resolve a name among 2,000 markets                   |      15.780 |           0.333 |            -97.9% |
| Check an order by name                               |      36.679 |           1.929 |            -94.8% |
| Place a market order by name                         |      64.696 |          19.694 |            -69.3% |
| Check an order with a Market object                  |       3.125 |           1.625 |            -47.6% |
| Place a market order with a Market object            |      30.376 |          21.581 |            -29.0% |
| Cancel by exchange order ID                          |      57.973 |          16.668 |            -71.2% |
| Place a market order with new IDs after 5,000 orders |      53.400 |          25.859 |            -51.6% |
| Decode and normalize 2,000 tickers                   |   7,137.625 |       5,185.792 |            -26.1% |
| Deliver a recorded ticker frame                      |       5.536 |           4.600 |            -18.4% |
| Deliver a recorded book frame                        |       5.647 |           5.429 |             -5.6% |
| Apply 1,000 order updates                            |  12,721.250 |       1,923.250 |            -85.0% |
| Apply 1,000 updates with 20 stops                    |  12,999.250 |       2,161.917 |            -83.9% |
| Apply 4,000 open orders                              | 131,097.000 |      11,525.333 |            -91.4% |
| Revise 1,000 existing orders                         |  10,396.800 |       3,466.667 |            -66.9% |
| Apply 100 successive fills                           |  12,327.667 |         464.263 |            -96.2% |
| Add a trade to the recent list                       |       1.258 |           0.258 |            -79.6% |
| Update an hourly chart from 18,000 minute candles    |     467.553 |           2.027 |            -99.6% |
| Load 400 levels per side                             |      45.198 |           4.545 |            -90.0% |
| Update the best bid and read a 400-level book        |       1.450 |           0.828 |            -44.1% |
| Load 20,000 levels per side                          |   2,559.780 |         493.408 |            -80.2% |
| Update the best bid and read a 20,000-level book     |      34.193 |           0.887 |            -97.4% |
| Assemble 300 candles                                 |      10.400 |           2.600 |            -74.7% |
| Assemble 30,000 candles in 100 pages                 |  46,862.000 |         574.718 |            -98.8% |

The order tests send OKX paper requests to an in-memory network with dummy credentials. They include validation, local signing and response handling. They exclude network delay, exchange processing and waiting for a real request budget. A named order uses the last of 2,000 spot markets. The lookup test cycles through all of them. The first two rows include creating and closing the connector with an existing market list.

The placement tests by name and by `Market` reuse the same client and exchange IDs. A third placement test fills the account's history first, then uses a `Market` and a fresh client ID and simulated exchange order number every time. The connector keeps its place in each index when forgetting old orders, so a busy account can skip entries it already removed.

Against the previous branch commit `f994ba7`, the median paired CPU savings over three runs were 20.5% for placing a market order by name, 20.1% with a `Market`, 47.9% with new IDs at capacity and 22.2% for cancelling an order.

The 100 fills belong to one order, with an update after each fill. The synthetic book tests load ordered snapshots and alternate inserting and removing the best bid, reading up to 500 levels each time. The history test assembles already decoded pages. The hourly chart starts with 300 hours of one-minute candles. Each trade changes the last minute. We check the resulting hourly bar and its volume.

## What reaches a book listener

The frame tests replay recorded OKX messages from JSON text through the listener. Before timing, the script checks that the two builds deliver the same book after each of 40 frames. During timing it checks the number of deliveries. For the full trading import, all three runs used less CPU time, with savings from 4.6% to 6.1%. The socket now uses one topic registry to deliver frames and restore subscriptions. The JSON reader skips more of the message when checking for long integer IDs.

The `--frames` option replays the book through the live prices import on its own. It uses 25 pairs of at least 300 ms per build. We repeated the run in fresh processes, switching which path came first. We also compared directly with `f994ba7`, the earlier build where the recorded book took 3.3% more CPU time than 0.2.3. Negative values mean less time per frame.

| Runtime and import                 | Compared with | Runs | Median change |           Range |
| ---------------------------------- | ------------- | ---: | ------------: | --------------: |
| Node 24, trading                   | 0.2.3         |    3 |         -5.6% |  -6.1% to -4.6% |
| Node 24, live prices               | 0.2.3         |    3 |         -6.6% | -10.9% to -5.3% |
| Bun 1.5.0, live prices (wall time) | 0.2.3         |    5 |         -4.9% |  -6.8% to -2.7% |
| Node 24, trading                   | `f994ba7`     |    3 |         -1.2% |  -1.8% to -1.1% |
| Node 24, live prices               | `f994ba7`     |    3 |         -0.4% |  -1.3% to +3.8% |

To check whether load order mattered, we ran all three builds together in Node 24. We tried all six load orders for each import. Each process rotated the order of the builds over six warmups and 18 timed rounds. Median paired CPU savings against 0.2.3 were 4.9% for live prices and 6.1% for trading. Against `f994ba7` the savings were 0.9% and 2.3%.

We also ran the original benchmark from `f994ba7` unchanged, with seven short samples of at least 40 ms per operation after two warmups. We ran 18 fresh processes per build, using all six launch orders three times each. The median time per book frame was 6.036 µs for 0.2.3, 5.998 µs for `f994ba7` and 5.963 µs for this build. The short test was noisy. The first five runs put this build 2.2% behind 0.2.3. With all 18 runs, the median was 1.2% lower. This build was faster than 0.2.3 in 12 of the 18 rounds. For small differences, prefer the longer paired samples.

In a single live prices run on each runtime, book delivery used 6.5% less CPU time than 0.2.3 on Node 22.24.0 and 3.7% less on Deno 2.9.10. In a separate check, 315 recorded messages across ten venues produced the same 292 book views in both builds. We also checked that up to 64 listeners sharing a connection saw the same updates.

### In the browser

We also bundled both versions as minified ES modules and replayed the same messages in headless Chromium 156 with the network offline. We compared the histories and order replies, then timed 17 alternating pairs of at least 120 ms per build after four warmups. We repeated this in three browser processes, reversing the input order for the middle run.

Across the three runs, median paired wall time for book delivery fell by 7.2% for both imports. Placing an order by name took 64.0% less wall time and cancellation took 65.9% less. These figures measure the library on this machine. A live exchange adds its own latency.

## What stays in memory

These are approximate bytes per instance after forced garbage collection on Node. The script keeps several instances alive, divides the change in heap and array buffer usage by their count and reports the median of five rounds. The table shows the median across the same three runs. The instances share input messages and price levels. A book includes its current view of up to 500 levels per side. These figures exclude the rest of the application, the market list and peak temporary allocations.

| State held                       | 0.2.3 (bytes) | This build (bytes) |
| -------------------------------- | ------------: | -----------------: |
| Idle account                     |         7,135 |              4,519 |
| Account after one cancellation   |         7,185 |              6,189 |
| Account after one order          |         7,176 |              6,746 |
| Account watching orders          |        11,000 |              8,123 |
| Account watching after one order |        11,617 |             10,961 |
| 1,000 open orders                |       753,708 |            401,144 |
| 1,000 orders with one fill each  |       804,171 |            699,974 |
| Book with 400 levels per side    |        15,824 |             13,519 |
| Book with 20,000 levels per side |       369,913 |            328,825 |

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
bun scripts/bench.mjs --frames "$previous" dist
bun run smoke --test-built "$previous"
```

The benchmark runs offline. The smoke test packs the library, installs it in a clean project and checks all entry points, declarations and README examples with TypeScript 5, 6 and 7. It checks the OKX sizes against 0.2.3 and rejects account or signing code in the public imports and live connection code in the reader. Giving it the earlier build also checks every live prices and trading import and all entry points together. Each must be smaller on all three size measures. With `--test-built`, the full test suite runs against the installed JavaScript. CI does both checks against the published 0.2.3 package. Only entry points shared by both versions count towards the size comparison.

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
