# Bybit and OKX order performance against YGCC

**The 10% target remains open.** Fast Exchange Connectors took less time than the starting branch on 72 of 72 latency measurements. It beat YGCC on 55 of 72 and met the required margin on 42. **15 of the 36 targets cleared that margin with both ID patterns.** OKX market buys used less CPU than the starting branch with both patterns. All 630 browser size checks fit the 10% budget.

The figures cover signed spot orders on a simulated transport. They measure local work through dispatch and through the returned acknowledgement. Real order arrival, fills and internet latency were outside this test. The results do not justify calling this the fastest connector on the market.

## Latency

The median reduction across the 72 measurements was 38.1% against the branch. This build beat YGCC on 24 of 24 p50 comparisons and led by at least 10% on 17 of them.

Each row counts individual latency metrics. A target passes only when the time is at most 90% of YGCC's time. No faster metric compensates for a miss.

| IDs     | Venue | Faster than branch | Faster than CCXT | Faster than YGCC | At least 10% ahead of YGCC |
| ------- | ----- | -----------------: | ---------------: | ---------------: | -------------------------: |
| Ordered | Bybit |              18/18 |            18/18 |            18/18 |                      14/18 |
| Ordered | OKX   |              18/18 |            18/18 |             8/18 |                       5/18 |
| Ordered | Both  |              36/36 |            36/36 |            26/36 |                      19/36 |
| Mixed   | Bybit |              18/18 |            18/18 |            15/18 |                      11/18 |
| Mixed   | OKX   |              18/18 |            18/18 |            14/18 |                      12/18 |
| Mixed   | Both  |              36/36 |            36/36 |            29/36 |                      23/36 |

### Results by percentile

Each percentile covers six dispatch and six completion targets per pattern. The last column counts targets that passed with both patterns.

| Percentile | Ordered IDs | Mixed IDs | Passed with both |
| ---------- | ----------: | --------: | ---------------: |
| p50        |        8/12 |      9/12 |             8/12 |
| p95        |        7/12 |      8/12 |             5/12 |
| p99        |        4/12 |      6/12 |             2/12 |

The largest gap was p99 completion for OKX market buys with ordered IDs. Fast Exchange Connectors took 125.30 µs against 79.93 µs for YGCC. At that YGCC time the target is 71.93 µs, which requires a further 42.6% reduction. Percentiles vary between launches. The score uses all four rotations.

### Why the tail matters

When each starting rotation was scored separately, the number of targets clearing 10% varied from 14 to 20 with ordered IDs and 17 to 23 with mixed IDs. The main score compares the median times across launches for each target, so it can differ from the per-launch counts.

For OKX market buys with ordered IDs, the slowest 1% contains 24 calls per launch. Across the four launches, 28 of these 96 calls were the first call of a block for Fast Exchange Connectors, compared with 27 for YGCC. Another 65 of our 96 occurred after the first ten calls of a block. Slow first calls alone cannot account for this gap. All samples count toward the latency figures.

A useful next experiment would trace order preparation, signing, dispatch and acknowledgement separately on a dedicated runner. The existing timestamps locate the delay relative to dispatch. They cannot distinguish CPU work from scheduling pauses.

### Dispatch and completion

Times are in microseconds in p50 / p95 / p99 order. Dispatch stops at the simulated transport. Completion includes the acknowledgement. The last column counts the three percentiles at that boundary. The scorer uses the full precision recorded in the CSV files.

#### Dispatch

| IDs     | Venue | Order      |                Branch |            This build |                  YGCC |                    CCXT | At least 10% ahead |
| ------- | ----- | ---------- | --------------------: | --------------------: | --------------------: | ----------------------: | -----------------: |
| Ordered | Bybit | Market buy | 9.23 / 36.53 / 130.80 |  5.78 / 14.98 / 84.77 |  7.81 / 27.44 / 97.37 | 27.40 / 116.88 / 269.19 |                3/3 |
| Ordered | Bybit | Limit sell | 8.56 / 39.01 / 118.63 |  5.34 / 19.52 / 78.98 |  7.53 / 25.22 / 94.09 | 26.10 / 128.36 / 287.04 |                3/3 |
| Ordered | Bybit | Cancel     |  7.71 / 16.64 / 87.68 |   4.13 / 7.10 / 59.16 |   4.49 / 9.72 / 70.75 |  14.71 / 48.69 / 174.65 |                2/3 |
| Ordered | OKX   | Market buy | 8.66 / 30.93 / 133.15 |  5.58 / 14.97 / 86.03 |  6.62 / 14.94 / 66.72 | 23.94 / 120.21 / 279.61 |                1/3 |
| Ordered | OKX   | Limit sell | 8.63 / 40.34 / 119.32 |  5.51 / 26.00 / 96.96 |  6.34 / 24.54 / 90.96 | 27.06 / 140.33 / 333.22 |                1/3 |
| Ordered | OKX   | Cancel     | 7.05 / 28.77 / 110.38 |  4.14 / 15.62 / 58.27 |  4.89 / 20.33 / 51.75 |  13.58 / 55.29 / 139.93 |                2/3 |
| Mixed   | Bybit | Market buy | 8.50 / 35.01 / 179.84 | 5.58 / 15.53 / 109.79 | 7.57 / 30.03 / 160.06 | 24.81 / 136.90 / 490.88 |                3/3 |
| Mixed   | Bybit | Limit sell | 8.60 / 43.29 / 169.03 |  5.32 / 20.06 / 91.85 |  7.54 / 23.75 / 93.60 | 27.28 / 134.85 / 397.56 |                2/3 |
| Mixed   | Bybit | Cancel     | 7.78 / 38.61 / 110.18 |  4.22 / 10.51 / 66.53 |  4.71 / 14.76 / 58.87 |  15.64 / 49.76 / 168.52 |                2/3 |
| Mixed   | OKX   | Market buy | 8.79 / 25.22 / 133.13 |  5.67 / 15.98 / 83.94 | 6.67 / 29.19 / 124.01 | 24.46 / 121.26 / 326.04 |                3/3 |
| Mixed   | OKX   | Limit sell | 8.76 / 33.77 / 122.55 |  5.39 / 18.50 / 99.06 |  6.21 / 17.04 / 93.22 | 24.59 / 138.23 / 376.07 |                1/3 |
| Mixed   | OKX   | Cancel     | 6.99 / 38.67 / 114.77 |  4.16 / 21.86 / 76.41 |  4.97 / 28.51 / 89.36 |  13.21 / 78.75 / 185.92 |                3/3 |

#### Completion

| IDs     | Venue | Order      |                 Branch |            This build |                  YGCC |                    CCXT | At least 10% ahead |
| ------- | ----- | ---------- | ---------------------: | --------------------: | --------------------: | ----------------------: | -----------------: |
| Ordered | Bybit | Market buy | 12.34 / 47.33 / 151.94 | 7.89 / 26.35 / 108.18 | 9.46 / 36.06 / 120.66 | 35.69 / 158.31 / 342.31 |                3/3 |
| Ordered | Bybit | Limit sell | 12.03 / 59.65 / 149.90 | 7.33 / 27.92 / 101.67 | 9.03 / 34.34 / 104.07 | 33.23 / 168.38 / 344.53 |                2/3 |
| Ordered | Bybit | Cancel     |  9.91 / 26.43 / 110.95 |   5.62 / 9.95 / 78.83 |  5.88 / 20.77 / 84.98 |  21.09 / 71.72 / 217.59 |                1/3 |
| Ordered | OKX   | Market buy | 11.51 / 43.37 / 167.44 | 7.60 / 21.48 / 125.30 |  8.10 / 20.13 / 79.93 | 31.14 / 151.94 / 358.78 |                0/3 |
| Ordered | OKX   | Limit sell | 12.07 / 48.61 / 152.94 | 7.48 / 39.11 / 127.15 | 7.85 / 38.16 / 100.95 | 35.02 / 176.87 / 406.88 |                0/3 |
| Ordered | OKX   | Cancel     |  9.13 / 41.05 / 136.58 |  5.60 / 21.63 / 78.00 |  6.24 / 23.39 / 71.29 |  19.92 / 76.28 / 202.10 |                1/3 |
| Mixed   | Bybit | Market buy | 10.98 / 46.63 / 231.06 | 7.49 / 30.27 / 145.17 | 9.09 / 36.42 / 212.45 | 31.98 / 189.06 / 619.39 |                3/3 |
| Mixed   | Bybit | Limit sell | 11.65 / 57.29 / 225.89 | 7.25 / 30.38 / 122.37 | 9.04 / 33.65 / 111.08 | 34.93 / 183.42 / 460.94 |                1/3 |
| Mixed   | Bybit | Cancel     |  9.47 / 42.35 / 130.91 |  5.71 / 17.02 / 82.31 |  6.09 / 17.98 / 76.86 |  22.12 / 75.22 / 226.07 |                0/3 |
| Mixed   | OKX   | Market buy | 11.71 / 42.06 / 170.67 | 7.72 / 25.16 / 108.08 | 8.18 / 36.42 / 136.97 | 31.68 / 162.09 / 414.27 |                2/3 |
| Mixed   | OKX   | Limit sell | 12.31 / 48.94 / 181.03 | 7.55 / 29.07 / 138.81 | 7.59 / 21.08 / 106.41 | 31.36 / 172.57 / 469.40 |                0/3 |
| Mixed   | OKX   | Cancel     |  9.09 / 43.97 / 153.01 | 5.64 / 29.79 / 100.20 | 6.32 / 33.75 / 121.49 | 19.37 / 118.29 / 248.08 |                3/3 |

## Process CPU per order

OKX market buys used 29.4% less CPU with ordered IDs and 34.0% less with mixed IDs than the starting branch. Across all six operations and both ID patterns this build used less CPU than YGCC in 10 of 12 comparisons.

These values include process user and system time in microseconds per call, across all threads. The last column measures the reduction from the starting branch. The CPU check covers OKX market buys under each ID pattern. The other CPU comparisons are diagnostic. OKX market buys used 11.9% more CPU than YGCC with ordered IDs and 12.3% less with mixed IDs. For OKX limit sells with mixed IDs this build used 6.3% more CPU than YGCC.

| IDs     | Venue | Order      | Branch | This build |  YGCC |  CCXT | Reduction |
| ------- | ----- | ---------- | -----: | ---------: | ----: | ----: | --------: |
| Ordered | Bybit | Market buy |  21.56 |      13.21 | 14.65 | 66.43 |     38.7% |
| Ordered | Bybit | Limit sell |  17.46 |      11.28 | 13.21 | 59.02 |     35.4% |
| Ordered | Bybit | Cancel     |  13.86 |       8.26 |  8.73 | 32.14 |     40.4% |
| Ordered | OKX   | Market buy |  18.85 |      13.31 | 11.89 | 73.38 |     29.4% |
| Ordered | OKX   | Limit sell |  17.98 |      11.15 | 11.21 | 54.22 |     38.0% |
| Ordered | OKX   | Cancel     |  12.63 |       7.90 |  9.07 | 29.45 |     37.4% |
| Mixed   | Bybit | Market buy |  23.56 |      17.52 | 18.25 | 64.87 |     25.6% |
| Mixed   | Bybit | Limit sell |  21.10 |      12.37 | 13.33 | 68.32 |     41.3% |
| Mixed   | Bybit | Cancel     |  13.24 |       8.15 |  8.82 | 34.12 |     38.4% |
| Mixed   | OKX   | Market buy |  21.57 |      14.23 | 16.22 | 71.00 |     34.0% |
| Mixed   | OKX   | Limit sell |  21.78 |      13.46 | 12.67 | 59.30 |     38.2% |
| Mixed   | OKX   | Cancel     |  13.32 |       8.75 |  9.40 | 33.70 |     34.3% |

## Browser budget

All 630 comparisons against v0.2.3 passed. 594 also fit within 2%. The biggest increase was 3.78% for `okx` with Vite 8 and Brotli, from 32,723 to 33,961 bytes. The check covers 21 exchange imports, both trading and live prices, five bundlers and three sizes for each output. The tools were esbuild 0.28.2, Bun 1.5.0, Vite 8.4.6, Vite 7.3.8 and webpack 5.114.5. The run reused recorded v0.2.3 reference bytes and rebuilt every candidate bundle.

The installed package also passed the combined esbuild checks. Each cell shows the change in bytes from v0.2.3 to this build.

| Imports         |                    Minified |                        gzip |                      Brotli |
| --------------- | --------------------------: | --------------------------: | --------------------------: |
| All live prices | 169,698 to 161,600 (-4.77%) |   60,704 to 60,077 (-1.03%) |   52,828 to 52,424 (-0.76%) |
| All trading     | 399,734 to 396,223 (-0.88%) | 146,712 to 148,419 (+1.16%) | 121,922 to 123,995 (+1.70%) |
| Every export    | 401,947 to 400,846 (-0.27%) | 147,651 to 150,345 (+1.82%) | 122,532 to 125,586 (+2.49%) |

## What changed and what was checked

- OKX uses native Base64 output for Node HMAC signatures. Its timestamp formatter reuses the UTC second while computing the exact millisecond on every request.
- Ordinary spot requests use a shorter serialization path. Escaped values, triggers, attached exits and other special cases keep their full encoding. A cancellation captures the market and order IDs once. It prepares the next route only when the previous route cannot find the order.
- The account keeps exact client and exchange IDs in a bounded index. Reused IDs and crowded buckets fall back to independent maps. Shared request deadlines retain individual abort signals.
- The Node and browser exports each matched 6,732 request and signature comparisons against the starting branch. There were 46,080 matching JSON cases. Both venues refused off-step amounts before sending and recovered an accepted order after a lost reply with one POST and one lookup. No live orders were placed.
- A separate comparison checked 667,026 ID lookups against the original maps across six capacities, including evictions, late replies and reused IDs. A further 960 signed requests checked balances, placement and cancellation with new and reused Kraken and Bitfinex accounts.

## Reproduce the comparison

Follow the [paired benchmark instructions](../scripts/competition/venues/README.md#check-both-id-patterns-against-the-branch). The control was the installed build of `838a49b`. The branch at `e81adcb` differed only in documentation. The run used YGCC 2.9.1, CCXT 4.6.0, Node 24.22.3 and Bun 1.5.0 on Linux x86-64. The runner had a four-CPU quota. The separate [Binance results](benchmark-ygcc.md) cover a different workload.

Each of the two patterns has 36 targets. Bybit ETH/BTC and OKX BTC/USDT each have a market buy, limit sell and cancellation by exchange order ID. Each operation has dispatch and completion at p50, p95 and p99. Mixed IDs permute the client IDs and use UUID-shaped Bybit order IDs. OKX exchange order IDs remain decimal.

The mixed run came first. Four fresh launches per venue and ID pattern rotated four clients. Each launch used four warm-up rounds and twelve measured rounds of 200 calls per operation and client. That gives 9,600 measured calls per client, venue, operation and pattern, for 460,800 calls in all. Every timed call had one signed request checked after the block. The scorer takes the median of launch results, with nearest-rank p95 and p99 inside each launch. Process CPU uses the median block cost divided by 200 before the median across launches.
