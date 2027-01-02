// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Our id for an order, in the form an exchange takes.
 *
 * An id that fits stays as it is, so it can be found again on the exchange's
 * own site. Any other is hashed and never cut or cleaned: two ids that begin
 * alike would become one, and an order whose answer got lost would be taken for
 * the one before it.
 *
 * An id that went through this once comes out of it unchanged the second time.
 * That is how an order is found by the id the exchange has for it.
 */

import { digest, hex } from './hmac'

/** Enough of a hash that no two orders ever share it. */
const DIGITS = 32

// A prefix can leave less room than the exchange normally allows.
// Check that length separately so the character rule is reusable.
export const fitId = (id: string, fits: RegExp, limit = Infinity): string =>
  id.length <= limit && fits.test(id)
    ? id
    : hex(digest(id)).slice(0, Math.min(DIGITS, limit))
