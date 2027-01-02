// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

import type { AccountFile } from '../format'
import type { Key, Market } from '../types'

/** One description serves both an adapter caller asking for the full list
 * and the account that needs only the first successful cancellation. */
export function cancelById(
  routes: NonNullable<AccountFile['cancel']['routes']>,
): AccountFile['cancel'] {
  return Object.assign(
    ({ id: marketId }: Market, id: string, key: Key) =>
      routes.map((make) => make(marketId, id, key)),
    { routes },
  )
}
