# Measuring the connectors

To avoid looking up a market for every order, resolve it once with `exchange.market(name)` and pass that `Market` to each order. If you keep using names, the connector remembers up to eight exact matches per market list. A ninth distinct name or a miss on the exact spelling builds an index. Building it takes time and memory once per list. A fresh list or a change of region uses the right index for that list.

## What a page downloads

Choose the smallest import that does what the page needs. These are bytes for a browser using OKX with esbuild 0.28.2, ES modules, minification and Brotli compression. The comparison build is version 0.2.3 at `b0d5018`.

| Code on the page                | Before, Brotli | After, Brotli | After, minified |
| ------------------------------- | -------------: | ------------: | --------------: |
| `createMarketReader(okxPrices)` |    Unavailable |        11,271 |          28,434 |
| `createExchange(okxPrices)`     |         19,232 |        20,002 |          55,371 |
| `createExchange(okx)`           |         34,665 |        35,542 |         100,830 |

For an OKX page that only makes public requests, switching to the reader cuts the compressed download by 41% compared with the previous prices import. The live prices bundle grew by 770 bytes and the trading bundle by 877 bytes. Both retain subscriptions, automatic recovery and the new market and book indexes. The reader shares the public request code, including rate limits and error handling. Use `createExchange` for live data, accounts and Kraken spot tickers.

The npm archive fell from 326,433 to 255,563 bytes. Unpacked, it fell from 1,119,472 to 886,533 bytes. Type declarations still carry the documentation. The JavaScript ships without a second copy, and the build keeps the annotations that let bundlers drop unused accounts.

## What the connector spends on each operation

These are main thread CPU times in microseconds on Node 24.22.3 on Linux. Each result is the median of three runs. Each run takes two warmup samples and the median of seven timed samples, each lasting at least 40 ms. Small differences can fall within the variation between runs.

| Operation                                        | Before (µs) | After (µs) |
| ------------------------------------------------ | ----------: | ---------: |
| Open a connector and look up one pair            |      64.892 |     47.559 |
| Open a connector and look up two pairs           |      64.995 |     52.224 |
| Resolve a name among 2,000 markets               |      18.999 |      0.393 |
| Check an order by name                           |      37.428 |      2.500 |
| Place a market order by name                     |      63.845 |     29.735 |
| Check an order with a Market object              |       3.249 |      1.833 |
| Place a market order with a Market object        |      27.903 |     26.165 |
| Cancel by exchange order ID                      |      63.453 |     21.055 |
| Decode and normalize 2,000 tickers               |   8,349.750 |  5,993.500 |
| Deliver a recorded ticker frame                  |       5.458 |      5.086 |
| Deliver a recorded book frame                    |       6.289 |      6.497 |
| Apply 100 successive fills                       |  12,916.250 |    758.625 |
| Add a trade to the recent list                   |       1.200 |      0.200 |
| Load 400 levels per side                         |      45.950 |      5.971 |
| Update the best bid and read a 400-level book    |       1.594 |      0.867 |
| Load 20,000 levels per side                      |   2,718.400 |    560.690 |
| Update the best bid and read a 20,000-level book |      34.001 |      0.967 |
| Assemble 300 candles                             |      11.317 |      5.500 |
| Assemble 30,000 candles in 100 pages             |  49,366.000 |    914.750 |

The order tests send OKX paper requests to an in-memory network with dummy credentials. They include validation, local signing and response handling. They exclude network delay, exchange processing and waiting for a real request budget. A named order uses the last of 2,000 spot markets. The lookup test cycles through all of them. The first two rows include creating and closing the connector with an existing market list.

The frame tests replay recorded OKX messages from JSON text through the listener. The recorded book trace took 3.3% more CPU time even though larger synthetic books got faster. The other book tests use ordered synthetic snapshots and alternate inserting and removing the best bid, reading up to 500 levels each time. The history test assembles already decoded pages. The 100 fills belong to one order, with an update after each fill.

## What stays in memory

These are approximate bytes of JavaScript heap retained after forced garbage collection. Each run holds several copies alive and divides the difference by the number of copies. Input messages and price levels are shared across copies. A book includes its current view of up to 500 levels per side. These figures exclude the rest of the application, the market list and peak temporary allocations.

| State held                       | Before (bytes) | After (bytes) |
| -------------------------------- | -------------: | ------------: |
| 1,000 open orders                |        707,246 |       384,763 |
| 1,000 orders with one fill each  |        772,215 |       697,850 |
| Book with 400 levels per side    |         15,842 |        13,450 |
| Book with 20,000 levels per side |        369,916 |       328,825 |

## Repeat the comparison

Use the Bun version in `package.json` and the same Node version for both builds. Run the benchmark with other work paused. On a Node release without `process.threadCpuUsage`, the script reports wall time instead.

```bash
bun install --frozen-lockfile
bun run build
bun run bench
bun run smoke
```

To compare with an earlier revision, build it in a second checkout and give this checkout's script the path to its output.

```bash
node --expose-gc scripts/bench.mjs ../previous/dist
node --expose-gc scripts/bench.mjs dist
```

The benchmark runs offline. The smoke test packs the library, installs it in a clean project and checks which modules reach the browser. It fails if either prices bundle includes the account or signing core, or if the reader includes the live session or subscription pool. It also checks the examples and declarations with TypeScript 5, 6 and 7.
