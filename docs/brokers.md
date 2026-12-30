# Marking orders as yours

Many exchanges pay whoever brings them orders: a broker, a partner, a referral or a builder program. They know whose app an order came through by a mark on it. This page says how to set yours, what it is at each exchange, and what it does to the people who trade.

**It is off unless you turn it on.** Without the option no order says who sent it, and there is no mark of ours anywhere in the code. A test at every exchange reads what leaves.

```ts
import { createExchange } from '@pairlens/fast-exchange-connectors'
import { okx } from '@pairlens/fast-exchange-connectors/okx'

const exchange = createExchange(okx, { broker: { code: 'YOURCODE' } })
```

Every order of every account you connect through that exchange has the mark then. Prices are asked for without it. You get a code by joining the program of the exchange, and a made up one does nothing at best.

What is missing from it, or does not belong there, is an error at `createExchange`, before anybody can trade. So is a `broker` at an exchange that documents no way to mark an order. TypeScript knows which is which.

## What each exchange takes

| Exchange        | `broker`                        | Where it ends up in an order                                                                      | Its program                                                                                                              |
| --------------- | ------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Binance         | `{ code }`                      | in front of the id of the order, as `x-` and the code                                             | [Link Program](https://developers.binance.com/docs/binance_link)                                                         |
| Binance Futures | `{ code }`, another one         | the same                                                                                          | the same                                                                                                                 |
| Bitfinex        | `{ code }`                      | `meta.aff_code`                                                                                   | [Developers' Reward](https://blog.bitfinex.com/announcements/explaining-the-developers-reward/)                          |
| Bitget          | `{ code }`                      | the header `X-CHANNEL-API-CODE`                                                                   | [API Broker](https://www.bitget.com/docs/uta/broker/api-broker)                                                          |
| ByBit           | `{ code }`                      | the header `X-Referer`                                                                            | [API Broker](https://bybit-exchange.github.io/docs/v5/broker/api-broker/guidance)                                        |
| Crypto.com      | `{ code }`                      | `broker_id`                                                                                       | [API Broker Programme](https://help.crypto.com/en/articles/8607633-what-is-the-crypto-com-exchange-api-broker-programme) |
| Gate            | `{ code }`                      | the header `X-Gate-Channel-Id`                                                                    | [Broker Program](https://www.gate.com/broker)                                                                            |
| Hyperliquid     | `{ address, feeBps }`           | `builder`                                                                                         | [Builder codes](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes)                                   |
| KuCoin          | `{ partner, name, key }`        | the headers `KC-API-PARTNER`, `KC-BROKER-NAME`, `KC-API-PARTNER-SIGN` and `KC-API-PARTNER-VERIFY` | [API Broker](https://www.kucoin.com/docs-new/rest/broker/api-broker/introduction)                                        |
| KuCoin Futures  | the same, from a set of its own | the same                                                                                          | the same                                                                                                                 |
| MEXC            | `{ code }`                      | the header `source`                                                                               | [Broker](https://www.mexc.com/api-docs/broker/mexc-broker-introduction)                                                  |
| OKX             | `{ code }`                      | `tag`                                                                                             | [Broker](https://www.okx.com/docs-v5/broker_en/)                                                                         |
| Polymarket      | `{ code }`                      | `builder`, which is signed with the order                                                         | [Builder Program](https://docs.polymarket.com/programs/builders/overview.md)                                             |

ByBit Futures takes the code of ByBit. **Bitvavo, Coinbase, HTX, Kalshi, Kraken, Kraken Futures and Upbit** document no mark for the orders of an app, so `broker` is refused there. If you know better, [open an issue](https://github.com/Pairlens/fast-exchange-connectors/issues) with a link to where they say it.

## What it does to the people who trade

**At Hyperliquid and Polymarket they can pay for it.** The fee of a builder comes on top of the fee of the exchange, so tell them before their first order.

- At Hyperliquid you name the fee yourself: `feeBps: '2.5'` is 0.025 percent of what is traded, and 0 to 10 is what it allows for perpetuals. Somebody has to allow your address that much first, with the wallet itself and not with an API wallet (`ApproveBuilderFee`). This library does not ask them for it. Until they did, the exchange refuses the order.
- At Polymarket the fee is part of your builder profile, and may be zero.

At the others you get a share of the fee that people pay anyway, going by how their programs describe it. Read what yours says: terms change, and some of them treat people who were invited by somebody else differently.

## Good to know

- **Ids at Binance get shorter.** 36 characters have to hold your code and the id. A `clientOrderId` that does not fit next to the code becomes digits made out of it, and this library finds the order by yours all the same.
- **The key of a KuCoin partner is a secret.** It signs, and whoever has it can sign as you. In a web page or a desktop app everybody can read it. Keep it on a server.
- **At Crypto.com a stop or a target carries no mark.** Its documentation has no field for one there.
- **ByBit in a web page** has not been tried with a mark. ByBit has to allow the header for browsers, and if it does not the order never leaves.
- **None of these has gone to an exchange with a real code yet.** They are written from the documentation of each, and what leaves is held in tests. The signature of Hyperliquid's builder is compared with the one its own Python library makes. If you have a code and an order does not show up in your program, [tell us](https://github.com/Pairlens/fast-exchange-connectors/issues).
