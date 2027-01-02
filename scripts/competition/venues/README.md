# Check Bybit and OKX spot orders offline

This separate check compares Fast Exchange Connectors, CCXT and YGCC on a market buy, a limit sell and cancellation by exchange order ID. It uses the first recorded spot market at each venue. Bybit uses ETH/BTC and 0.012 ETH with a limit price of 0.04 BTC. OKX uses BTC/USDT and 0.012 BTC with a limit price of 49,000 USDT. Compare clients within each venue.

## Repeat from the repository root

Use Node 24 and the Bun version in the root package. This example installs the original comparison versions. For an exact replay, restore the saved `unified` and `ygcc` project files from the same benchmark run and use `npm ci --ignore-scripts` in each project. Keep the two lockfiles and record the connector commit, platform and Node version alongside the results.

```bash
set -e
bun install --frozen-lockfile
bun run build
work=$(mktemp -d)
for name in unified ygcc; do
  mkdir "$work/$name"
  printf '%s\n' '{"private":true}' > "$work/$name/package.json"
done
npm install --prefix "$work/unified" --save-exact --ignore-scripts ccxt@4.6.0
npm install --prefix "$work/ygcc" --save-exact --ignore-scripts @ygcc/ygcc@2.9.1
scripts=scripts/competition/venues
for run in 0 1 2; do
  for venue in bybit okx; do
    RUN=$run node "$scripts/orders.mjs" "$venue" dist/node "$work/unified" "$work/ygcc" > "$work/$venue-$run.csv"
  done
done
node "$scripts/score.mjs" "$work"/{bybit,okx}-{0,1,2}.csv > "$work/summary.csv"
cat "$work/summary.csv"
```

Append `--quick` to an order command to inspect one request per client and operation. The scorer rejects these short runs.

## What is timed

The clients sign with dummy credentials. The harness blocks sockets and supplies a simulated fetch response. Each call must send exactly one POST to the expected URL. The harness checks the timestamp, HMAC, headers, complete order body and returned exchange ID or cancellation outcome after the timed block. Client IDs and simulated exchange IDs are distinct. All three clients request a buy sized in the base asset. The OKX limit check allows the extra base currency field CCXT supplies.

The clients have market metadata loaded. For Bybit, the connector checks the simulated unified account once before timing, and CCXT starts with that configuration. Exchange rate limits are disabled or given enough capacity. Each client gets at least 210 ms between block starts so its signing clock can advance by one millisecond per call. Client order rotates every block and launch.

Three fresh processes per venue run three warmup blocks and 12 measured blocks of 200 sequential calls per client and operation. This gives 2,400 timed calls per launch for each metric. Dispatch ends at the simulated transport. Completion includes parsing the serialized acknowledgement and returning from the public method. The CPU column on the first row of each block records process user and system time for the entire block. It includes all threads, which differs from the calling thread measurement in the weekly CPU check.

The scorer validates all six schedules. For each launch it reports the median and nearest rank p95 and p99 wall times, plus the median of the 12 CPU times divided by the block size. All times are in microseconds. The final row for each client and operation shows the median of each statistic across launches. The CSVs allow independent rescoring. To verify signed order fields again, rerun the order commands.

These numbers describe local work on the successful path. The clients return different amounts of order metadata. Network delay, exchange processing, actual fills, concurrent requests, subscriptions and failure recovery are outside this comparison.

## Check both ID patterns against the branch

Keep the built control from the previous checkout in a separate directory. Set `control` to its absolute `dist/node` path. Use the same Node version, competitor installations, `scripts` and `work` as above. The paired run also loads the control as a fourth client. It runs one process per starting rotation, with four warm-up rounds. No order is shared between clients. Each receives the same sequence of input IDs for its own orders.

```bash
set -e
for ids in mixed ordered; do
  mkdir -p "$work/$ids"
  for run in 0 1 2 3; do
    for venue in bybit okx; do
      RUN=$run node "$scripts/orders.mjs" "$venue" dist/node "$work/unified" "$work/ygcc" \
        --control "$control" --ids "$ids" > "$work/$ids/$venue-$run.csv"
    done
  done
  node "$scripts/score.mjs" --ids "$ids" "$work/$ids"/{bybit,okx}-{0,1,2,3}.csv > "$work/$ids/summary.csv"
done
node "$scripts/targets.mjs" "$work" > "$work/targets.csv"
```

Ordered IDs have increasing decimal suffixes. Mixed IDs use a deterministic permutation for the client ID, UUID-shaped order numbers for Bybit and increasing decimal order numbers for OKX. Inputs and replies are prepared outside timing. The scorer checks the pattern on every raw row as well as the schedule.

The last command checks all 16 raw files again. For each pattern it compares 36 median launch statistics with YGCC. There are two venues, three operations, two timing boundaries and three percentiles. A latency passes when the connector takes at most 90% of YGCC's time. The command writes the full comparison and exits unsuccessfully if any latency misses or if OKX market buy process CPU exceeds the control under either pattern. It also reports CCXT and the other CPU measurements for context.

See the [measured Bybit and OKX results](../../../docs/benchmark-ygcc-orders.md) for a breakdown by venue, ID pattern, timing boundary and percentile.
