// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * What comes out of the library, the same for every exchange.
 *
 * Two rules hold for all of it. Every size and volume is in the asset itself
 * (BTC, not contracts and not dollars). And what an exchange does not say is
 * `null`: a zero would be an answer, and a wrong one.
 */

export type Side = 'buy' | 'sell'

/** Coins on hand, a perpetual future, or one outcome of a question. */
export type MarketKind = 'spot' | 'perp' | 'outcome'

/** How an exchange wants a price written. Every limit it names has to hold. */
export type PriceRule = {
  /** The price is a multiple of this, as a decimal text: '0.01'. */
  step?: string
  /** At most this many digits after the point. */
  decimals?: number
  /** At most this many digits that count. A whole number is always fine. */
  figures?: number
  /** Not here: with five figures 123456 is no price, and 123460 is. */
  wholeToo?: true
  /**
   * Its step grows with the price. From `from` on it is `step`, highest first,
   * and the last one begins at 0.
   */
  ladder?: ReadonlyArray<{ from: string; step: string }>
  /** Has to stay under this, as an outcome that pays 1 never costs 1. */
  below?: string
}

/** What an order's size has to be, in the unit the exchange counts orders in. */
export type SizeRule = {
  /** The size is a multiple of this, as a decimal text: '0.001'. */
  step: string
  /**
   * The smallest and the largest order it says it takes, for a form to show. An
   * order beyond them leaves all the same, and the exchange answers it: some let
   * one through that closes what is left of a position.
   */
  min?: string
  max?: string
  /** The order has to be worth at least this much of the quote currency. */
  minWorth?: string
}

/** What an outcome is the answer to, and what became of it. */
export type Outcome = {
  /** The answer: 'Yes', or the name of a team. */
  label: string
  question: string
  /** The exchange's own name for what the question belongs to. */
  event: string | null
  /** When the trading ends, in milliseconds. It may end sooner. */
  endsAt: number | null
  /** What one contract paid, between 0 and 1. Null until it is settled. */
  paid: number | null
}

export type Market = {
  /** The exchange's own name for it, exactly as its API spells it. */
  id: string
  kind: MarketKind
  base: string
  quote: string
  /** What a future is settled in. */
  settle?: string
  /** False for one that is listed and cannot be traded right now. */
  open: boolean
  price: PriceRule
  size: SizeRule
  /** How much of the asset one unit of an order's size is. 1 when it counts coins. */
  contractSize: number
  maxLeverage?: number
  /** Only of an outcome, which costs between 0 and 1 and pays 1 or nothing. */
  outcome?: Outcome
  /** What only this exchange needs to know about it, such as a number for orders. */
  own?: Readonly<Record<string, string | number | boolean>>
}

export type Candle = {
  /** When it opened, in milliseconds. */
  ts: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

/** A price and how much waits there. */
export type Level = readonly [price: number, size: number]

/** Everybody who watches a book gets the same lists, so nobody may change them. */
export type Book = {
  /** Best first: the highest bid, the lowest ask. */
  readonly bids: ReadonlyArray<Level>
  readonly asks: ReadonlyArray<Level>
  ts: number
}

export type Trade = {
  id: string
  price: number
  size: number
  /** Who crossed the spread, never the one whose order was waiting. */
  side: Side
  ts: number
}

export type Ticker = {
  last: number
  bid: number | null
  ask: number | null
  high24h: number | null
  low24h: number | null
  /** In the asset itself. */
  volume24h: number | null
  /** The same in the quote currency. */
  quoteVolume24h: number | null
  /** In percent. */
  change24h: number | null
  mark: number | null
  index: number | null
  /** What a perpetual pays at its next funding, as a fraction: 0.0001 is 0.01%. */
  funding: number | null
  /** In the asset itself. */
  openInterest: number | null
  ts: number
}

/** What a perpetual pays next. */
export type FundingRate = {
  /** The exchange's own name for the market. */
  id: string
  /** As a fraction of the position, for one period: 0.0001 is 0.01%. */
  rate: number
  /** Hours between two payments. */
  everyHours: number
  /** The next payment, in milliseconds. */
  nextAt: number | null
  mark: number | null
  index: number | null
  ts: number
}

/** A payment that has happened. */
export type PastFundingRate = { rate: number; ts: number }

/** How much of a contract was held at a moment, in the asset itself. */
export type PastOpenInterest = { openInterest: number; ts: number }

export type Timeframe =
  | '1m'
  | '3m'
  | '5m'
  | '15m'
  | '30m'
  | '1h'
  | '2h'
  | '4h'
  | '6h'
  | '8h'
  | '12h'
  | '1d'
  | '3d'
  | '1w'
  | '1M'

/** One value for a stream: all of it, or what changed since the last one. */
export type CandleNews = { whole: boolean; candles: Array<Candle> }

// Questions people bet on

/** An outcome as a list shows it. Its `market` says the rest. */
export type PredictionPrice = {
  /** The exchange's own name for it, as in `Market`. */
  id: string
  /**
   * The `base` of its `Market`, which is the same as `id` unless that is only a
   * number.
   */
  name: string
  label: string
  /** What it traded at last, and what it paid once it is settled. */
  price: number | null
  bid: number | null
  ask: number | null
  /** How far the price is from where it was a day ago: 0.03 is three cents. */
  change24h: number | null
}

export type PredictionMarket = {
  id: string
  question: string
  /** Tells it from the others of its event: 'Above $100,000'. */
  shortName: string | null
  picture: string | null
  /** What decides it, in the exchange's own words. */
  rules: string | null
  /** Where the answer is read, such as an address, where it says so. */
  source: string | null
  /** The number it is about, such as a price to beat. */
  strike: number | null
  outcomes: Array<PredictionPrice>
  /** 'closed' takes no orders any more, and nobody knows yet what it pays. */
  state: 'open' | 'closed' | 'settled'
  opensAt: number | null
  endsAt: number | null
  /** When the game it is about begins. */
  startsAt: number | null
  /** From when on it measures, when it asks where a price will be by its end. */
  measuresFrom: number | null
  /** Contracts traded so far, and what they came to, whichever it says. */
  volume: number | null
  quoteVolume: number | null
  volume24h: number | null
  quoteVolume24h: number | null
  /** What waits in its books, in the quote currency. */
  liquidity: number | null
  /** In contracts. */
  openInterest: number | null
}

/** Something that will be decided, and all that is asked about it. */
export type PredictionEvent = {
  id: string
  title: string
  /** The exchange's own word for what it is about. */
  category: string | null
  /** More such words, where it has several. */
  tags: Array<string>
  picture: string | null
  markets: Array<PredictionMarket>
  /** At most one of the questions ends in a yes. */
  oneWinner: boolean
  endsAt: number | null
  volume: number | null
  quoteVolume: number | null
  liquidity: number | null
}

/** Which events, in one of these ways. */
export type EventsWanted =
  | { busy: true }
  | { text: string }
  /** One of the exchange's own words. */
  | { category: string }
  | { id: string }
  /** Those that come again and again, such as every 15 minutes. */
  | { series: string }

// Accounts and orders

/**
 * What a key consists of. Which fields it has is up to the exchange, and its
 * file says it: `createExchange(okx).connect` wants an OKX key.
 */
export type Key<TField extends string = string> = Readonly<
  Record<TField, string>
>

/**
 * Whose app an order came through, for the program an exchange has for that.
 * Nobody's unless you say so. See `ExchangeOptions.broker`.
 */
export type Broker<TField extends string = string> = Readonly<
  Record<TField, string>
>

/**
 * How much, and of what. One of the three, because the same number means a
 * different order in each: 1,000 DOGE and 1,000 contracts of 1,000 DOGE.
 */
export type OrderSize =
  | { coins: string }
  | { contracts: string }
  /** In the quote currency. Only where an exchange takes it that way. */
  | { money: string }

/**
 * Prices something waits for: a `stop` for when the market goes against you, a
 * `target` for when it goes your way. With both, whichever is reached first ends
 * the other.
 */
export type StopAndTarget =
  { stop: string; target?: string } | { stop?: string; target: string }

/**
 * An order. Prices and sizes are text, and what is written is what leaves: one
 * that the exchange does not take as it stands is refused, never rounded.
 */
export type Order = {
  /**
   * Yours, and another one for every order. An answer that got lost is found by
   * it. Any text will do. Where an exchange takes only shorter ones or other
   * letters it gets up to 32 hexadecimal digits that are made out of yours, and
   * shows those on its own site: OKX, for one, takes letters and digits only.
   * Here it is always found by the one you gave it.
   */
  clientOrderId: string
  /** Has to be what the account is. */
  mode: 'live' | 'paper'
  market:
    | Market
    | { base: string; quote: string; settle?: string }
    | { outcome: string }
  side: Side
  size: OrderSize
  /**
   * Waits until the market gets there. With a stop and a target it is one order
   * at market that goes at whichever comes first.
   */
  trigger?: StopAndTarget
  /**
   * Orders that close what this one opens. They go along with it, and the
   * exchange places them once it has filled.
   */
  exits?: StopAndTarget
  /** May only make a position smaller. */
  reduceOnly?: boolean
  /**
   * What a position is opened with. Where it is a setting of the market it is
   * set first, and when that does not work the order does not leave. Left out
   * it is what is set.
   */
  leverage?: number
} & (
  | {
      type: 'limit'
      price: string
      /** Is refused when it would trade right away. */
      postOnly?: boolean
    }
  | {
      type: 'market'
      /** The worst price it may fill at, where that has to be said. */
      worstPrice?: string
    }
)

export type OrderState =
  /** Waits in the book, or for its trigger. */
  | 'open'
  | 'filled'
  /** Over, by whoever's doing. Part of it may have filled. */
  | 'cancelled'
  /** The exchange never took it. */
  | 'refused'

/** An order as the exchange has it. Sizes are in the asset itself. */
export type AccountOrder = {
  /** The exchange's number for it. */
  id: string
  /**
   * Yours. Of an order that was not placed through this account object it is
   * what the exchange has, which may be another way to write it. Either finds it.
   */
  clientOrderId: string | null
  market: Market
  side: Side
  type: 'market' | 'limit'
  /** Null for one that takes any price. */
  price: string | null
  /** What it waits for, or waited for. */
  trigger: StopAndTarget | null
  /**
   * One of a pair in two orders: when the other one is over so is this, and
   * cancelling it cancels both.
   */
  paired: boolean
  reduceOnly: boolean
  /** Closes whatever the position is by then. Its size may be 0. */
  wholePosition: boolean
  size: string
  filled: string
  /** What it filled at. Null while nothing has, or while that is not known. */
  averagePrice: string | null
  /** Less than zero is money back. */
  fee: { amount: string; currency: string } | null
  state: OrderState
  /** The exchange's own word for why it is over. */
  why: string | null
  createdAt: number
  updatedAt: number
}

export type Balance = {
  currency: string
  total: string
  /** What can be used for something new. */
  available: string
  /**
   * Futures settled in this currency are paid in this one, where an exchange
   * lets an account choose: OKX takes USDC for what counts in USD.
   */
  settles?: string
  /**
   * This money pays for coins and for futures. Told of futures, where some
   * accounts have money of their own for them, so nobody counts it twice.
   */
  isShared?: true
}

export type Position = {
  market: Market
  side: 'long' | 'short'
  /** In the asset itself, always above zero, and exact: `{ coins: size }`. */
  size: string
  /** What it was opened at, on average. */
  entry: number | null
  /** The price the exchange goes by. */
  mark: number | null
  /** Where the exchange closes it. */
  liquidation: number | null
  leverage: number | null
  /** Has money of its own set aside, instead of all that the account has. */
  isolated: boolean
  /** Not cashed in yet, in the currency it is settled in. */
  profit: number | null
  /** All of it at the price of now, in that currency too. */
  worth: number | null
  /** What is set aside for it. */
  margin: number | null
  /** The least that has to be, or it is closed. */
  maintenance: number | null
}

export type Leverage = { times: number; isolated: boolean }
