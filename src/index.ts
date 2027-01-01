// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
export { createExchange, createMarketReader } from './core/exchange'
export { withAllTools as withAccount } from './core/connect'
export { webNetwork } from './network'
export { contractsInCoins, fitPrice, fitSize } from './fit'
export { ExchangeError, isExchangeError, isTemporary } from './errors'
export { TIMEFRAME_MS } from './format'
export type {
  Abilities,
  Exchange,
  ExchangeOptions,
  KeptMarkets,
  MarketLike,
  MarketName,
  MarketReader,
  ReaderOptions,
  OutcomeName,
  Stop,
} from './core/exchange'
export type {
  Account,
  CancelAnswer,
  OrderAnswer,
  OrderName,
} from './core/account'
export type { Rounding } from './fit'
export type { StreamState } from './core/watch'
export type { ErrorKind } from './errors'
export type { ExchangeFile, PriceFile } from './format'
export type {
  Network,
  SocketConnect,
  SocketConnection,
  SocketEvents,
  SocketMessage,
} from './network'
export type * from './types'
