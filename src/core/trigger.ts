// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * A stop or a target, for an exchange that only knows whether an order waits
 * for a price that rises or for one that falls.
 */

import type { Trigger, TriggerKind } from '../format'
import type { Side } from '../types'

export const rises = (side: Side, { kind }: Pick<Trigger, 'kind'>): boolean =>
  (kind === 'target') === (side === 'sell')

export const kindOf = (side: Side, isUp: boolean): TriggerKind =>
  isUp === (side === 'sell') ? 'target' : 'stop'
