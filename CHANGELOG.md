# Changelog

All notable changes to `@pairlens/fast-exchange-connectors` are documented here.
This project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Until 1.0
a new minor version may change how something is called.

## 0.3.0

- Pages that only make public requests can use `createMarketReader` with a prices import.
  The code for live connections and trading stays out of the page.
- Market lookups, order checks, book updates and long charts take less work.
  The combined live prices bundle is smaller than in 0.2.3. With esbuild and
  Brotli, the combined trading bundle grew by 1.7%.
- Node uses native HMAC for signed requests. Browsers can use Web Crypto for
  ordinary Binance requests and sign urgent orders synchronously. If you serve
  raw modules, [update your import map](docs/RELEASING.md#check-both-signing-implementations).
- Binance can cancel an order directly by client ID when its exchange order
  number is unknown. A known exchange order number still takes priority.
- Bybit and OKX prepare cancellation requests as needed, keeping the original
  market and order IDs across attempts. Both exchanges spend less time preparing
  and signing spot orders. See the [offline measurements](docs/benchmark-ygcc-orders.md).
- A book with a bad checksum is repaired before it reaches a listener. Reconnecting
  during a repair no longer leaves a second request running.
- Compressed updates from HTX and Hyperliquid take less work to read. The buffer
  for the unpacked message now stays within the size limit as it grows.
- A repeated fill in an order history counts once when the account asks about fees.
- An account keeps its feed only while someone is listening. Closing the account
  also stops watches that are still waiting for a key or an account number.
- When the order history is full, a final update still reaches the listener
  and a trigger that changed its order number keeps its earlier fills.
- Fills that arrive after a stop gets a new order number now update the original
  order with their price and fees.

## 0.2.3

The outcomes of an event at Polymarket and Kalshi came one after the other. Eight of them over a
week took 1 to 2 seconds at Polymarket and around 6 at Kalshi. Now Polymarket takes about 0.6, and
Kalshi is asked once for all eight, which is over in the time of that one request.

- **`candles` takes `after`**, a moment: you get the candles since then and no older ones, the
  first being the one of that moment. Without a `limit` you get all of them. Where little
  happens, `limit` alone makes the library look further and further back until it has as many,
  and a chart of one week does not need that.
- **What `events` says about one event is remembered.** Its outcomes are not looked up one by one
  any more before their first candle, price or book.
- **Some of Polymarket's busiest questions had no chart, no price and no book**, and no order for
  them could leave. Polymarket gives a part of its older questions a second number for each
  answer, and nothing is found under that one.
- **Polymarket's history** comes in up to three parts, which are asked for at the same time.
- **Kalshi's candles** of several outcomes leave as one request when you want them in the same
  moment. It costs as much as one of them did.

For whoever writes a file for an exchange: `candles` may return several requests, and a request
may have a `together`.

Everything a screen full of prices needs at the start comes sooner, on every exchange.

- **An old list of markets answers at once.** `markets()` and `tickers()` waited for a new list
  whenever the one you kept was older than an hour, so the first prices of a day waited too. Now
  they answer with what is there and fetch the new one meanwhile. A list older than a week is
  still waited for. An order or a position in a market that the old list does not have waits for
  the new one, so nothing of an account is left out.
- **OKX counts each path of its API by itself, and so do we.** Thirty prices no longer hold up
  the candles that are asked for at the same moment.
- **Kraken gives ten requests at once and then one a second.** We waited ten seconds for the
  eleventh. It goes after one second now.
- **`canWait` on `candles`**, for the small lines of a long list. Whatever else waits for its turn
  goes before them, so a chart somebody opens meanwhile does not stand behind thirty lines.
- **The pages of a long history** leave at the same time, three at most, and not one after the
  other. That is the difference for more than 200 candles at Upbit and Bitget, and for more than
  300 at OKX, Coinbase and Crypto.com.
- **Kraken Futures has no limit on what is public.** We asked for 20 things in ten seconds at
  most, and a page of open interest took that long.

## 0.2.2

Only words. The code is the one of 0.2.1.

- **How to start** is clearer in the README: on paper, then with very small amounts, and with an
  acceptance test of your own before you ship anything. The library is offered as is.
- **[docs/brokers.md](docs/brokers.md)** says how to see that your mark arrives.

## 0.2.1

Every real exchange is looked at every night from now on, in public. The first look found these.

- **`openInterest` at OKX and at Polymarket.** Both always answered that they do not say it, and
  `exchange.has` promised that they do. Now they say it.
- **A bid that was older than its ask.** The day's figures at Bitvavo come with prices of some
  seconds ago, which took the place of those of now, so a bid could stand above the ask. The
  same could happen at any exchange that only tells the side that changed. When the two do not
  go together any more, the older one is `null` until the exchange says it again.

## 0.2.0

A review of everything you can call, before anybody gets used to it. Several names changed.
TypeScript finds each of them for you, and the table below says what it was.

- **Your own broker or referral code**, for whoever has a deal with an exchange:
  `createExchange(okx, { broker: { code: 'YOURCODE' } })`. Eleven exchanges document a way to
  mark an order, and [docs/brokers.md](docs/brokers.md) has what each of them takes. It is off
  unless you set it, and nothing of ours is in there.
- **An order goes by the id you gave it.** `cancelOrder` and `order` take `{ clientOrderId }`
  as well as `{ id }`, and what comes back about an order has your id as you wrote it, also
  where the exchange got it in a shorter form.
- **Two long ids never become one.** At Gate and Bitget an id that was too long was cut at the
  end, so `rebalance-2026-12-30-account-main-1` and `-2` could be the same order to them. It
  is hashed now, as it was everywhere else. An order placed there with 0.1 under a long id is
  found by its number, and not by that id.
- **`exchange.has`** says what works before you ask: `has.fundingRates`, `has.watchTrades`. In
  a web page it says what a web page gets.
- **`account.checkOrder`** says what is wrong with an order without sending it.
- **A watch never throws.** What will never bring anything says `refused` and why, through
  `onState`, or to `onError` and then the console when nobody listens. Nothing is told before
  you have the function that stops it, and a mistake in one listener no longer keeps the
  others from hearing.
- **Every error of a watch is an `ExchangeError`**, with a `kind`. A socket that did not open
  gave a plain one before. What a web page may not hear is `needs-app` and not `refused`.
- **Prices without the code for orders.** Every exchange comes twice: `okx` with everything,
  and `okxPrices` for an app that shows prices and places no orders. One exchange is 17 to 20 KB
  in a page then, and not 32 to 52 KB.
- **Less work for each message.** A message about an order book takes KuCoin Futures 14 times
  less time than before. OKX Futures and bitcoin in dollars at Coinbase, whose book is 40,000
  levels deep, take about a third, and Kraken and Kraken Futures less than half. That is a
  replay of real messages in Node 22, once it has warmed up. A side of a book on which nothing
  happened is the same list as before, so an app may compare the two and draw nothing.
- **A smaller package**: 318 KB to download and not 780 KB. The source maps are gone. The code is
  as TypeScript leaves it, with its comments, so you can still read it and step through it.
- **The kind of key is in the types.** `createExchange(okx).connect` asks for a passphrase and
  `createExchange(binance).connect` does not.
- **A size of a position is exact.** It is text like every other size, so it can go into the
  order that closes it.
- **A name without `settle` is the market for coins**, at an exchange that has both.
- A key with a character that fits into no header (such as a curly quote) is an error of the
  kind `key`, and the order was never sent. It was `unknown` before.
- Web workers count as a web page.

| It was                                               | It is                                                                |
| ---------------------------------------------------- | -------------------------------------------------------------------- |
| `id` of an order you place                           | `clientOrderId`                                                      |
| `ownId` of an order you get                          | `clientOrderId`                                                      |
| `cancelOrder(market, id)`                            | `cancelOrder(market, { id })`                                        |
| `order(market, { ownId })`                           | `order(market, { clientOrderId })`                                   |
| `trigger: { kind: 'stop', price }`                   | `trigger: { stop: price }`                                           |
| `trigger` and `otherTrigger`                         | `trigger: { stop, target }`                                          |
| `butNot` of an accepted order                        | `exitsRefused`                                                       |
| `worth24h`, `worth`                                  | `quoteVolume24h`, `quoteVolume`                                      |
| `fundings`, `pastFundings`, `Funding`, `PastFunding` | `fundingRates`, `pastFundingRates`, `FundingRate`, `PastFundingRate` |
| `size` of a position, a number                       | text                                                                 |
| `onTrouble`                                          | `onError`                                                            |
| `mayPass`, `SPAN_MS`, `TroubleKind`                  | `isTemporary`, `TIMEFRAME_MS`, `ErrorKind`                           |

For those who write an exchange of their own: the account goes in with `withAccount`, and an
exchange that sends gzip files says so with `unpack: unzip` on its socket.

## 0.1.1

- **A book, for whoever comes back at once.** Somebody who stopped watching a book and
  watched it again in the same moment heard nothing more, at most exchanges. The exchange
  was not asked again, so it never sent the whole book that its changes belong to.
- **A ticker at Upbit, for whoever comes back within a minute.** It stayed empty until the
  next trade, for the same reason.
- `anew` is gone from `Topic`, for those who write an exchange of their own. Every topic is
  asked for anew now.

## 0.1.0

The first version, taken out of the [Pairlens](https://github.com/Pairlens/trading-terminal)
trading terminal, where every exchange runs on it.

- **Fifteen exchanges**: Binance, Bitfinex, Bitget, Bitvavo, ByBit, Coinbase, Crypto.com,
  Gate, HTX, Hyperliquid, Kraken, KuCoin, MEXC, OKX and Upbit. Binance, ByBit, Hyperliquid,
  Kraken, KuCoin and OKX with their perpetual futures.
- **Two prediction markets**: Kalshi and Polymarket.
- **Live** books, candles, trades and tickers that repair themselves after a lost connection.
- **Accounts**: orders with stops and targets, balances, positions and leverage, on paper
  where the exchange has a place to practise.
