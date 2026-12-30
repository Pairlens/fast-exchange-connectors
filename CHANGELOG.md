# Changelog

All notable changes to `@pairlens/fast-exchange-connectors` are documented here.
This project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Until 1.0
a new minor version may change how something is called.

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
