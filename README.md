# Fast Exchange Connectors

**One TypeScript API for 17 exchanges and prediction markets.** Live prices, order books, candles, accounts and orders, in a web page, on a server or in a desktop app. Free and MIT licensed, and we add nothing to your orders.

<a href="https://pairlens.finance/connectors#play"><img src="docs/assets/open-live.svg" alt="Try it live" height="40" /></a>&nbsp;
<a href="https://pairlens.finance/connectors#exchanges"><img src="docs/assets/open-exchanges.svg" alt="See what each one can do" height="40" /></a>

[A live order book](#a-live-order-book) · [An order](#an-order) · [Exchanges](#exchanges) · [Everything it does](#everything-it-does) · [Adding an exchange](docs/adding-an-exchange.md) · [Changelog](CHANGELOG.md) · [Fast Financial Charts](https://github.com/Pairlens/fast-financial-charts) · [Pairlens terminal](https://github.com/Pairlens/trading-terminal)

<a href="#installation"><img src="docs/assets/badge-runs-in.svg" alt="Runs in browsers, Node, Bun and Deno" height="20" /></a>
<a href="https://www.npmjs.com/package/@pairlens/fast-exchange-connectors?activeTab=dependencies"><img src="docs/assets/badge-dependencies.svg" alt="Both runtime dependencies are noble packages for signatures" height="20" /></a>
<a href="LICENSE"><img src="docs/assets/badge-license.svg" alt="MIT license" height="20" /></a>
<a href="https://github.com/Pairlens/fast-exchange-connectors/actions/workflows/nightly.yml"><img src="https://github.com/Pairlens/fast-exchange-connectors/actions/workflows/nightly.yml/badge.svg?branch=main" alt="How last night's look at the real exchanges went" height="20" /></a>

<a href="https://pairlens.finance/connectors#play"><img src="docs/assets/hero.png" alt="Do I have to learn 17 APIs? One API for 17 exchanges: Binance, OKX, Coinbase, Kraken, ByBit, Hyperliquid, KuCoin, Gate, Bitget, MEXC, HTX, Crypto.com, Bitfinex, Bitvavo, Upbit, Kalshi and Polymarket. And yours" width="100%" /></a>

Every exchange in the [Pairlens](https://pairlens.finance) trading terminal runs on this package. We wrote it so that nobody stands between an order and the exchange, and we give it away for the same reason.

You will like it if:

- **You want to learn one thing, not seventeen.** A book, a candle, an order and an error look the same at Kraken as they do at Hyperliquid. Change the exchange and keep your code.
- **You are tired of looking after connections.** A lost update, a dead line, a laptop that slept: the library notices, repairs the book, fetches the missing candles and carries on.
- **You want to know what leaves.** Your order goes from your program straight to the exchange, the way you wrote it. No server of ours, no broker code, no fee.
- **You count kilobytes.** Your page carries the exchanges you import and no others. For OKX, requests alone take about 11 KiB, live prices take 18.5 KiB and trading takes 34 KiB (minified with Brotli compression).
- **You read what you run.** An exchange is one file for its prices and one for its accounts. Neither opens a connection, starts a timer or remembers anything.

## Installation

```bash
npm i @pairlens/fast-exchange-connectors
```

`bun add`, `pnpm add` and `yarn add` work the same way. It is made of ES modules with type declarations and runs in browsers, Node 22 and later, Bun and Deno. It uses two [noble](https://paulmillr.com/noble/) packages for signatures, `@noble/hashes` and `@noble/curves`. A bundler can leave both out of a page that uses only prices.

## A live order book

<a href="https://pairlens.finance/connectors#play"><img src="docs/assets/same-code.svg" alt="The same few lines of code, first for OKX, then for Kraken, Coinbase, ByBit and KuCoin. Only the name of the exchange changes, and the order book of BTC-USDT there appears beside it" width="100%" /></a>

```ts
import { createExchange } from '@pairlens/fast-exchange-connectors'
import { okx } from '@pairlens/fast-exchange-connectors/okx'

const exchange = createExchange(okx)

const stop = exchange.watchBook(
  { base: 'BTC', quote: 'USDT' },
  ({ bids, asks }) => {
    console.log(bids[0], asks[0]) // [price, size], the best one first
  },
)

// Later:
stop()
exchange.close()
```

You get a whole book, sorted, every time it changes. Behind that one call the library finds the market, opens a connection, asks for the book, puts the changes into it and checks that none went missing.

Does your app only show prices? Import `okxPrices` in place of `okx`. The code for accounts and orders stays out of your page then, which is about half of it. Every exchange has one, such as `binancePrices` and `krakenFuturesPrices`.

## Prices without a live connection

For a page that asks for a price, a book or some history, use `createMarketReader` with the prices import. This leaves the code for connections and accounts out of the page.

```ts
import { createMarketReader } from '@pairlens/fast-exchange-connectors'
import { okxPrices } from '@pairlens/fast-exchange-connectors/okx'

const reader = createMarketReader(okxPrices)
try {
  const book = await reader.book({ base: 'BTC', quote: 'USDT' })
  console.log(book.bids[0], book.asks[0])
} finally {
  reader.close()
}
```

The reader has the same public requests as `createExchange`. Check `reader.has` to see which ones the exchange can answer. For subscriptions, accounts or prices that only come over a socket, such as Kraken spot tickers, use `createExchange`.

[See how we measure speed, memory and download sizes.](docs/performance.md)

## Candles without holes

<a href="https://pairlens.finance/connectors#play"><img src="docs/assets/repairs-itself.svg" alt="What if the connection drops? It repairs itself. Candles arrive minute by minute, the connection is gone for eight of them, it comes back, and the eight missing candles take their places" width="100%" /></a>

```ts
exchange.watchCandles(
  { base: 'ETH', quote: 'USDT' },
  '1m',
  ({ whole, candles }) => {
    // whole: the first call has all of the history
    // after that: only the candles that changed
  },
)
```

History and stream are joined for you. After a lost connection the missing minutes are fetched and arrive in order. There is nothing for you to do, so you are not told to do anything.

## An order

```ts
const practice = createExchange(okx, { paper: true })
const account = practice.connect({
  key: { apiKey: 'your key', secret: 'its secret', passphrase: 'yours' },
})

const answer = await account.placeOrder({
  clientOrderId: 'order1',
  mode: 'paper',
  market: { base: 'BTC', quote: 'USDT' },
  side: 'buy',
  type: 'limit',
  price: '50000',
  size: { coins: '0.001' },
  exits: { stop: '48000' },
})
```

What comes back has a `state`:

| `state`    | What it means                                                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `accepted` | The exchange has it, and this is its number for the order.                                                                                                                     |
| `refused`  | It does not, and here is why, in the exchange's own words.                                                                                                                     |
| `unknown`  | The line went dead, and the exchange could not be asked afterwards either. The library has already looked for your order by its id, so look yourself before you send it again. |
| `checked`  | Only on paper, at an exchange that has no test network but looks an order over. It would have taken it. Nothing was placed.                                                    |

`watchOrders` tells you what happens to it from then on.

> **Start with `paper: true`, then with very small amounts.** We run this library in production in [Pairlens](https://pairlens.finance), with thousands of automated tests and a nightly check that reads prices from real exchanges. Like any other software, it can still have bugs. Never ship a tool or a product built on it, for yourself or for others, before it has passed a full acceptance test of all your requirements.
>
> You use the library at your own risk. It is offered as is, without warranties of any kind, and to the fullest extent the law permits its authors and contributors accept no liability for any loss or damage.

## A prediction market

A prediction market has more questions than anybody would load, so you search for them. Each answer to a question is a market of its own, with a name you can keep.

```ts
import { kalshi } from '@pairlens/fast-exchange-connectors/kalshi'

const exchange = createExchange(kalshi)
const [event] = await exchange.events({ text: 'fed rate' })
const [market] = event.markets
const [yes] = market.outcomes

exchange.watchBook({ outcome: yes.id }, ({ asks }) => {
  console.log(market.question, asks[0])
})
```

A price is what one contract costs, between 0 and 1. It pays 1 when that answer turns out to be right, and nothing when it does not. Orders, candles and trades work as they do everywhere else.

## Exchanges

Fifteen exchanges and two prediction markets. Each has an address of its own to import from, such as `@pairlens/fast-exchange-connectors/okx`.

|                       &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;                        | Exchange    | Import                       | Markets           | In a web page           | With `paper: true`                         |
| :-------------------------------------------------------------------------------: | ----------- | ---------------------------- | ----------------- | ----------------------- | ------------------------------------------ |
|   <img src="docs/assets/logos/binance.webp" alt="" width="20" align="center" />   | Binance     | `binance`, `binance-futures` | coins, perpetuals | prices                  | its Demo Mode                              |
|  <img src="docs/assets/logos/bitfinex.webp" alt="" width="20" align="center" />   | Bitfinex    | `bitfinex`                   | coins             | live prices [1]         | a paper sub-account of yours               |
|   <img src="docs/assets/logos/bitget.webp" alt="" width="20" align="center" />    | Bitget      | `bitget`                     | coins             | prices                  | its demo account                           |
|   <img src="docs/assets/logos/bitvavo.webp" alt="" width="20" align="center" />   | Bitvavo     | `bitvavo`                    | coins             | prices and accounts     | not possible                               |
|    <img src="docs/assets/logos/bybit.webp" alt="" width="20" align="center" />    | ByBit       | `bybit`, `bybit-futures`     | coins, perpetuals | prices and accounts     | its test network                           |
|  <img src="docs/assets/logos/coinbase.webp" alt="" width="20" align="center" />   | Coinbase    | `coinbase`                   | coins             | prices                  | looks an order over                        |
|  <img src="docs/assets/logos/cryptocom.webp" alt="" width="20" align="center" />  | Crypto.com  | `cryptocom`                  | coins             | prices and accounts     | its sandbox, for companies it invites      |
|    <img src="docs/assets/logos/gate.webp" alt="" width="20" align="center" />     | Gate        | `gate`                       | coins             | prices                  | its test network                           |
|     <img src="docs/assets/logos/htx.webp" alt="" width="20" align="center" />     | HTX         | `htx`                        | coins             | prices and accounts [2] | its Demo Trading, not from a web page      |
| <img src="docs/assets/logos/hyperliquid.webp" alt="" width="20" align="center" /> | Hyperliquid | `hyperliquid`                | perpetuals        | prices and accounts     | its test network                           |
|   <img src="docs/assets/logos/kalshi.webp" alt="" width="20" align="center" />    | Kalshi      | `kalshi`                     | questions         | nothing                 | its demo site                              |
|   <img src="docs/assets/logos/kraken.webp" alt="" width="20" align="center" />    | Kraken      | `kraken`                     | coins             | prices                  | looks an order over                        |
|                                                                                   |             | `kraken-futures`             | perpetuals        | live prices [1]         | looks an order over                        |
|   <img src="docs/assets/logos/kucoin.webp" alt="" width="20" align="center" />    | KuCoin      | `kucoin`, `kucoin-futures`   | coins, perpetuals | live prices [1]         | looks an order over, classic accounts only |
|    <img src="docs/assets/logos/mexc.webp" alt="" width="20" align="center" />     | MEXC        | `mexc`                       | coins             | live prices [1]         | looks an order over                        |
|     <img src="docs/assets/logos/okx.webp" alt="" width="20" align="center" />     | OKX         | `okx`                        | coins, perpetuals | prices and accounts [3] | its demo account                           |
| <img src="docs/assets/logos/polymarket.webp" alt="" width="20" align="center" />  | Polymarket  | `polymarket`                 | questions         | prices and accounts     | not possible                               |
|    <img src="docs/assets/logos/upbit.webp" alt="" width="20" align="center" />    | Upbit       | `upbit`                      | coins             | prices and accounts     | looks an order over                        |

[1] Only what it streams, so no list of pairs and no candles. KuCoin streams the book and the trades there, MEXC the ticker. [2] Without stops. [3] Accounts with OKX in Europe, the US and Australia let no web page in.

**In a web page** is a decision of the exchange and not ours: a browser only reads answers that say it may. A server, a command line tool and a desktop app read everything. What a page cannot have is refused with an error that says so.

**Where you live matters.** Several exchanges are another company, or closed, depending on the country. Say yours and the right one is asked: `createExchange(okx, { region: 'ES' })`. Whether you may trade there is between you and the exchange.

## Everything it does

| Of an exchange                                                         |                                                   |
| ---------------------------------------------------------------------- | ------------------------------------------------- |
| `markets`, `market`, `events`                                          | what it lists, with the steps of prices and sizes |
| `candles`, `ticker`, `tickers`, `book`, `trades`                       | asked once                                        |
| `fundingRates`, `pastFundingRates`, `openInterest`, `pastOpenInterest` | of perpetuals                                     |
| `watchCandles`, `watchTicker`, `watchTrades`, `watchBook`              | live, until you call what they return             |
| `connect`                                                              | gives you somebody's account                      |

| Of an account                                      |                                                                            |
| -------------------------------------------------- | -------------------------------------------------------------------------- |
| `check`                                            | a sentence when this key cannot trade                                      |
| `checkOrder`                                       | a sentence when this order could not leave                                 |
| `placeOrder`, `cancelOrder`                        | market and limit orders, stops, targets, exits that go along with an order |
| `order`, `openOrders`, `pastOrders`                | what became of them                                                        |
| `balances`, `positions`, `leverage`, `setLeverage` | what is in it                                                              |
| `watchOrders`, `watchBalances`                     | live                                                                       |

What an exchange does not have is an error too, and it says what is missing. Nothing is made up instead. `exchange.has` says it beforehand, also what a web page gets: `if (exchange.has.fundingRates) …`. The types carry the rest of the documentation: rest on a name in your editor.

## What it promises

<a href="https://pairlens.finance/connectors"><img src="docs/assets/nothing-added.svg" alt="What do you add to my orders? We add nothing to your orders. On the left an order as you write it, on the right the message OKX gets: market, mode, side, size, type, your id and price, and nothing else" width="100%" /></a>

- **Nothing is added to your orders.** No broker code, no referral and no fee of ours. Tests read what leaves. Only you can add something, [a code of your own](#a-broker-code-of-your-own).
- **An order says everything, or it does not leave.** Paper or live, coins or contracts or money, market or limit. Nothing is guessed and nothing is rounded. `fitPrice` and `fitSize` round for you when you ask them to, before the order.
- **Prices and sizes are text.** A computer's 0.1 + 0.2 has no place in an order.
- **Your key stays with you.** It signs, and it is in no message, no error and no address.
- **Unknown is `null`, never 0.** An exchange that does not say its 24 hour high does not get one made up.
- **A read that failed throws.** An empty list means that there is nothing, not that nobody answered. Every error has a `kind` you can act on: `busy`, `region`, `unlisted`, `network` and a few more.
- **Sizes are in coins**, also where an exchange counts in contracts.
- **You own the network.** Hand in your own `fetch` and sockets, for a proxy, a recording or a desktop app.
- **The real exchanges are looked at every night.** [A program](scripts/nightly/look.ts) asks them everything it can without a key, watches a market, leaves it and comes back. [Every night's report](https://github.com/Pairlens/fast-exchange-connectors/actions/workflows/nightly.yml) is public. No order is sent.

### A broker code of your own

If you have a deal with an exchange, your orders can say that they come from you. This is off until you set it, and there is no code of ours in here.

```ts
const exchange = createExchange(okx, { broker: { code: 'YOURCODE' } })
```

Eleven exchanges have a way to mark an order. [Marking orders as yours](docs/brokers.md) says what each of them takes, and what it means for the people who trade.

## Yours is missing?

An exchange is one file for its prices and one for its accounts, and both only say how its messages are spelled. Most are a few hundred lines long. Connections, books, candles and what happens after a cut are written once, in the core, so a fix there is a fix for all of them. Most of the work of adding one is reading its documentation, and [Adding an exchange](docs/adding-an-exchange.md) takes you through the rest.

## Working on it

```bash
bun install
bun run test        # on frames recorded from the exchanges, no network needed
bun run typecheck
bun run format
bun run nightly okx # the real one, the way it is looked at every night
```

An exchange that changed something, a market that reads wrong, an exchange you miss: [open an issue](https://github.com/Pairlens/fast-exchange-connectors/issues), and never put a key in it.

## License

[MIT](LICENSE), so yes, you can sell what you build with it. It belongs to none of these exchanges, and their names and logos are theirs. Trading can lose you money, and what you do with this is up to you.
