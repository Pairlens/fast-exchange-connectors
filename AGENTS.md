# Working on this library

`README.md` says what it does and what it promises. `docs/adding-an-exchange.md` says how an exchange is written, and is worth reading before any change to one. `docs/RELEASING.md` says how a version goes out.

## The rules

- **`src/core/` is written once, for all of them.** Connections, books, candles, budgets, orders, what happens after a cut. `src/exchanges/` holds one file per exchange for its prices and one for its accounts, which only say how messages are spelled. They open no connection, start no timer and remember nothing. When an exchange needs something `src/format.ts` cannot say, the format grows for all of them.
- **An order leaves as it was asked for or not at all.** Nothing is rounded, guessed or filled in. No field may say who sent it: no broker code, no referral, no fee. The one exception is the `broker` that whoever uses the library sets (`docs/brokers.md`). It is off by default, no code of ours or of anybody is in the source, and `brokers.test.ts` holds both.
- **An answer is `accepted`, `refused` or `unknown`**, and `unknown` only after the exchange was asked for the order by our id.
- **Written from the exchange's own documentation**, never from another library's code, and tested on frames recorded from the exchange (`src/__tests__/frames/`). No recording may name an account.
- **Nothing of Node or Bun in `src/`** outside the tests. `bun run typecheck` holds that.
- **Two dependencies, both noble.** A third needs a very good reason.
- A key is in no message, no error and no address.

## Before a pull request

```bash
bun run format
bun run typecheck
bun run test
bun run build && bun run lint:package && bun run smoke
```

`smoke` packs the package, installs it in a project of its own, uses it there, and compiles the examples of the README with TypeScript 5, 6 and 7. Pairlens reads the types with 6, so all three have to pass.

## The nightly run

`.github/workflows/nightly.yml` looks at every real exchange each night (`scripts/nightly/`: `rows.ts` who, `look.ts` what, `report.ts` what is said). Whatever fails is looked at again after five minutes, and what fails twice is one push to a phone (the `ALERT_PUSH_URL` secret) and one open issue with the label `nightly`. Try it with `bun run nightly okx kraken`, and set `SECOND_LOOK_MS=1000` when you do not want to wait. A check that can only pass is worth nothing: a new one gets a test in `nightly.test.ts` that shows it failing. `quiet` is for a market that gave nothing to look at, never for an exchange that behaves oddly.

## What people read

Text people read (README, docs, changelog, error messages) is plain English in whole sentences, without em or en dashes. Every source file starts with the two license lines the others have.
