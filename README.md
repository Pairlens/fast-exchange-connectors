# Fast Exchange Connectors

**One way to talk to every crypto exchange, from its live prices to your orders.** Seventeen exchanges and prediction markets, in plain TypeScript, for a web page, a server or a desktop app. Free, MIT licensed, and nothing of ours is ever added to your orders.

[Exchanges](#exchanges) · [Orders](#an-order) · [What it promises](#what-it-promises) · [Adding an exchange](docs/adding-an-exchange.md) · [Changelog](CHANGELOG.md) · [Pairlens terminal](https://github.com/Pairlens/trading-terminal)

Every exchange in the [Pairlens](https://pairlens.finance) trading terminal runs on this package. It was written so that nobody stands between an order and the exchange, and so that the hard parts exist once: connections, books, candles and what happens after a cut are the same code for all of them, and an exchange is a file that says how its messages are spelled.

## Installation

```bash
npm i @pairlens/fast-exchange-connectors
```

`bun add`, `pnpm add` and `yarn add` work the same way. It is made of ES modules with type declarations and runs in browsers, Node 22 and later, Bun and Deno. Its one dependency is [noble](https://paulmillr.com/noble/), for signatures. You load the exchanges you import and no others: about 45 KB for one, about 115 KB for all of them (brotli).

## A live order book

```ts
import { createExchange } from '@pairlens/fast-exchange-connectors'
import { hyperliquid } from '@pairlens/fast-exchange-connectors/hyperliquid'

const exchange = createExchange(hyperliquid)

const stop = exchange.watchBook(
  { base: 'BTC', quote: 'USDC' },
  ({ bids, asks }) => {
    console.log(bids[0], asks[0])
  },
)

// Later:
stop()
exchange.close()
```

You get a whole book, sorted, every time it changes. Behind that one call the library finds the market, opens a connection, asks for the book, puts the changes into it and checks that none went missing. When one did, or when your laptop slept, it repairs the book and tells you nothing, because there is nothing for you to do.

## Candles without holes

```ts
exchange.watchCandles(
  { base: 'ETH', quote: 'USDC' },
  '1m',
  ({ whole, candles }) => {
    // whole: the first call has all of the history
    // after that: only the candles that changed
  },
)
```

History and stream are joined for you. After a lost connection the missing minutes are fetched and arrive in order.

## An order

```ts
const practice = createExchange(hyperliquid, { paper: true })
const account = practice.connect({
  key: { address: '0x…', privateKey: '0x…' },
})

const answer = await account.placeOrder({
  clientOrderId: 'my-first-order',
  mode: 'paper',
  market: { base: 'BTC', quote: 'USDC' },
  side: 'buy',
  type: 'limit',
  price: '50000',
  size: { coins: '0.001' },
  exits: { stop: '48000' },
})
```

What comes back has a `state`:

- `accepted` has the exchange's number for the order.
- `refused` says why, in the exchange's own words.
- `unknown` means that the line went dead and the exchange could not be asked afterwards either, so look before you send it again. Before you get this one, the library has already looked for your order by its id.
- `checked` you only see on paper, at an exchange that has no test network but looks an order over. It would have taken it. Nothing was placed.

`watchOrders` tells you what happens to it from then on.

**Practise first.** This is a young library. OKX's demo account has taken every kind of order from it, for coins. The orders of the other exchanges are held against their documentation, and the signatures against the exchange's own code where there is some, but we have not sent a real one to them ourselves yet. Start with `paper: true`, then with an amount you can lose, and [tell us](https://github.com/Pairlens/fast-exchange-connectors/issues) what you find.

## What will happen next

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

Each has an address of its own to import from, such as `@pairlens/fast-exchange-connectors/okx`.

| Exchange    | Import                       | Markets           | In a web page           | With `paper: true`                         |
| ----------- | ---------------------------- | ----------------- | ----------------------- | ------------------------------------------ |
| Binance     | `binance`, `binance-futures` | coins, perpetuals | prices                  | its Demo Mode                              |
| Bitfinex    | `bitfinex`                   | coins             | nothing                 | a paper sub-account of yours               |
| Bitget      | `bitget`                     | coins             | prices                  | its demo account                           |
| Bitvavo     | `bitvavo`                    | coins             | prices and accounts     | not possible                               |
| ByBit       | `bybit`, `bybit-futures`     | coins, perpetuals | prices and accounts     | its test network                           |
| Coinbase    | `coinbase`                   | coins             | prices                  | looks an order over                        |
| Crypto.com  | `cryptocom`                  | coins             | prices and accounts     | its sandbox, for companies it invites      |
| Gate        | `gate`                       | coins             | prices                  | its test network                           |
| HTX         | `htx`                        | coins             | prices and accounts [1] | its Demo Trading, not from a web page      |
| Hyperliquid | `hyperliquid`                | perpetuals        | prices and accounts     | its test network                           |
| Kalshi      | `kalshi`                     | questions         | nothing                 | its demo site                              |
| Kraken      | `kraken`                     | coins             | prices                  | looks an order over                        |
|             | `kraken-futures`             | perpetuals        | nothing                 | looks an order over                        |
| KuCoin      | `kucoin`, `kucoin-futures`   | coins, perpetuals | nothing                 | looks an order over, classic accounts only |
| MEXC        | `mexc`                       | coins             | nothing                 | looks an order over                        |
| OKX         | `okx`                        | coins, perpetuals | prices and accounts [2] | its demo account                           |
| Polymarket  | `polymarket`                 | questions         | prices and accounts     | not possible                               |
| Upbit       | `upbit`                      | coins             | prices and accounts     | looks an order over                        |

[1] Without stops. [2] Accounts with OKX in Europe, the US and Australia let no web page in.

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
| `placeOrder`, `cancelOrder`                        | market and limit orders, stops, targets, exits that go along with an order |
| `order`, `openOrders`, `pastOrders`                | what became of them                                                        |
| `balances`, `positions`, `leverage`, `setLeverage` | what is in it                                                              |
| `watchOrders`, `watchBalances`                     | live                                                                       |

What an exchange does not have is an error too, and it says what is missing. Nothing is made up instead. `exchange.has` says it beforehand, also what a web page gets: `if (exchange.has.fundingRates) …`. The types carry the rest of the documentation: rest on a name in your editor.

## What it promises

- **Nothing is added to your orders.** No broker code, no referral and no fee of ours. Tests read what leaves. If you are in the broker program of an exchange, you can [set a mark of your own](docs/brokers.md). It is off until you do.
- **An order says everything, or it does not leave.** Paper or live, coins or contracts or money, market or limit. Nothing is guessed and nothing is rounded. `fitPrice` and `fitSize` round for you when you ask them to, before the order.
- **Prices and sizes are text.** A computer's 0.1 + 0.2 has no place in an order.
- **Your key stays with you.** It signs, and it is in no message, no error and no address.
- **Unknown is `null`, never 0.** An exchange that does not say its 24 hour high does not get one made up.
- **A read that failed throws.** An empty list means that there is nothing, not that nobody answered. Every error has a `kind` you can act on: `busy`, `region`, `unlisted`, `network` and a few more.
- **Sizes are in coins**, also where an exchange counts in contracts.
- **You own the network.** Hand in your own `fetch` and sockets, for a proxy, a recording or a desktop app.

## Small on purpose

An exchange is one file for its prices and one for its accounts. Neither opens a connection, starts a timer or remembers anything. Hyperliquid's are about 330 and 480 lines, OKX's 460 and 580. So a fix in the core is a fix for all of them, and most of the work of adding an exchange is reading its documentation: [Adding an exchange](docs/adding-an-exchange.md).

## Working on it

```bash
bun install
bun run test        # on frames recorded from the exchanges, no network needed
bun run typecheck
bun run format
```

An exchange that changed something, a market that reads wrong, an exchange you miss: [open an issue](https://github.com/Pairlens/fast-exchange-connectors/issues), and never put a key in it.

## License

[MIT](LICENSE). It belongs to none of these exchanges. Trading can lose you money, and what you do with this is up to you.
