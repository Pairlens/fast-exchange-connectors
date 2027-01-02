# Measure signed orders in Chromium

Run this optional diagnostic from the checkout used to produce a trusted
`bun run bench:competition --browser` result. It uses Python 3 and Playwright
outside the package. Run on an idle machine without credentials. A fresh run
executes the saved bundles. The script checks their SHA-256 values against
the saved manifest. A checksum cannot establish who supplied an artifact.

```bash
python3 -m venv /path/to/venv
. /path/to/venv/bin/activate
python -m pip install playwright==1.62.0
python -m playwright install chromium

evidence=/path/to/benchmark
probe=scripts/competition/chromium/measure.py
python "$probe" "$evidence" --out rival.jsonl > rival.csv
python "$probe" "$evidence" --previous /path/to/prior/benchmark --pairs 12 --out prior.jsonl > prior.csv
```

Set `CHROMIUM` to an installed executable to use that browser instead. To
compare an older build without its original benchmark directory, give
`--previous` a trusted Binance factory bundle exporting `create`. The script
records its hash. Use a new output file for each run. Add `--quick` for one
pair of short checks. Discard these timings.

To check the inputs and recompute the CSV from the saved measurements,
repeat the same command with `--check` in place of `--out`. This step only
needs Python, the original inputs and the JSONL file.

```bash
python "$probe" "$evidence" --check rival.jsonl | cmp - rival.csv
```

Each of six pairs by default uses two new contexts in the same headless
Chromium process. The candidate runs first in odd pairs. By default the
other page runs binance-api-node. Both pages receive the same offline
Binance Spot replies. Each page rotates market buys, limit sells and
cancellations through 15 rounds of 200 calls per operation. The fixture
checks returned IDs and states. Python checks the request count, endpoint,
HTTP method, API key, timestamp, HMAC and all order fields outside the timed
block. No order reaches an exchange.

Elapsed time uses `performance.now()` around each block. CPU time uses
Chrome DevTools main-thread ticks around the call into the page. Both include
reply handling. Each number is the median per page, then the median across
pages. Timings skip the first round. Reported changes are relative to the
reference. Smaller is better. Wins compare the two pages in each pair.
Small differences can reverse between launches.

Retained JavaScript bytes are the change in used heap from before import to
after 9,000 requests with the account open. Both readings follow two forced
collections. Retained total bytes include the change in backing storage.
The sampled peak is the highest used heap after import, after a block or
after the final collection. Sampling can miss shorter spikes. These measures
do not cover the whole browser process. The diagnostic has no effect on the
weekly score.

Each line after the JSONL header records one page. The header includes
browser and Playwright versions, the schedule and hashes of both bundles,
the fixture and the page driver. If the two clocks differ by 2 ms or more
for any block, the diagnostic fails. Keep the failed log and rerun on an
idle host. The script never removes a slow block from a completed round.

Run `python3 -B scripts/competition/chromium/test_measure.py` for the
offline verification tests. Those tests use only the standard library.

## Compare CPU over shorter intervals

When host load varies between pages, use `--interleave` as a separate
diagnostic. Both pages load before the first block in separate contexts.
Each runs the same operation for 200 calls in turn. The first client
alternates after every block and every new pair. Both pages wait until at
least 220 ms after the second client started the previous block.

```bash
python "$probe" "$evidence" --previous /path/to/prior/benchmark --interleave --out blocks.jsonl > blocks.csv
python "$probe" "$evidence" --previous /path/to/prior/benchmark --interleave --check blocks.jsonl | cmp - blocks.csv
```

The check verifies the recorded order and spacing of blocks as well as the
usual page checks. The output uses the same per-page medians. Keep this
comparison separate from the default results. Keeping two pages open and
switching focus between them can affect both timings and memory.
