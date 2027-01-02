// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Numbers as people write them. An order's price and size stay text from the
 * person to the exchange, and whatever has to be worked out on the way is
 * worked out here, exactly: 0.1 + 0.2 is 0.3.
 */

import type { Rounding } from '../fit'
import type { PriceRule } from '../types'

/** `digits` divided by ten to the power of `places`. */
export type Decimal = { readonly digits: bigint; readonly places: number }

export const ZERO: Decimal = { digits: 0n, places: 0 }
export const ONE: Decimal = { digits: 1n, places: 0 }

// Positive decimal text with no exponent or redundant leading or trailing zeros.
export const AMOUNT = /^(?:[1-9]\d*|(?:0|[1-9]\d*)\.\d*[1-9])$/
const WRITTEN = /^(-?\d+)(?:\.(\d+))?(?:[eE]([+-]?\d{1,3}))?$/

const power = (exponent: number): bigint => 10n ** BigInt(exponent)

/** Null for what is not a number. */
export function readDecimal(text: string): Decimal | null {
  // Most exchange quantities are short, unsigned and have no exponent.
  // Fifteen digits fit exactly before the conversion to a bigint.
  if (text.length && text.length <= 15) {
    let places = 0
    let value = 0
    for (let i = 0; i < text.length; i++) {
      const digit = text.charCodeAt(i) - 48
      if (digit >= 0 && digit <= 9) value = value * 10 + digit
      else if (text[i] === '.' && i && i + 1 < text.length && !places)
        places = text.length - i - 1
      else return readFull(text)
    }
    return { digits: BigInt(value), places }
  }
  return readFull(text)
}

function readFull(text: string): Decimal | null {
  const found = WRITTEN.exec(text.trim())
  if (!found) return null
  const part = found[2] ?? ''
  const places = part.length - Number(found[3] ?? 0)
  const digits = BigInt(found[1] + part)
  return places >= 0
    ? { digits, places }
    : { digits: digits * power(-places), places: 0 }
}

/** For numbers the library knows itself, such as the step of a market. */
export function decimal(value: string | number): Decimal {
  // Open orders often have nothing filled yet, and a spot unit is one coin.
  if (value === 0 || value === '0') return ZERO
  if (value === 1 || value === '1') return ONE
  if (Number.isSafeInteger(value)) return { digits: BigInt(value), places: 0 }
  const read = readDecimal(String(value))
  if (!read) throw new Error(`Not a number: ${value}`)
  return read
}

/** As an exchange wants it: no zeros at the end, no exponent. */
export function writeDecimal({ digits, places }: Decimal): string {
  if (digits === 0n || places === 0) return String(digits)
  const sign = digits < 0n ? '-' : ''
  const all = String(sign ? -digits : digits).padStart(places + 1, '0')
  const at = all.length - places
  let end = all.length
  while (end > at && all[end - 1] === '0') end--
  return sign + all.slice(0, at) + (end === at ? '' : '.' + all.slice(at, end))
}

/** Spell an amount without an exponent or trailing fractional zeros. */
export const plain = (value: string | number): string =>
  writeDecimal(decimal(value))

const width = (a: Decimal, b: Decimal): number => Math.max(a.places, b.places)

// The same scales recur in prices and fills. Keep only the common ones.
const scales: bigint[] = []
function at({ digits, places }: Decimal, wanted: number): bigint {
  if (places === wanted || digits === 0n) return digits
  const n = wanted - places
  return digits * (n <= 18 ? (scales[n] ??= power(n)) : power(n))
}

export function compare(a: Decimal, b: Decimal): number {
  const places = width(a, b)
  const difference = at(a, places) - at(b, places)
  return difference === 0n ? 0 : difference > 0n ? 1 : -1
}

export function plus(a: Decimal, b: Decimal): Decimal {
  if (a === ZERO) return b
  const places = width(a, b)
  return { digits: at(a, places) + at(b, places), places }
}

export const minus = (a: Decimal, b: Decimal): Decimal =>
  plus(a, { places: b.places, digits: -b.digits })

export const multiply = (a: Decimal, b: Decimal): Decimal =>
  b === ONE
    ? a
    : {
        digits: a.digits * b.digits,
        places: a.places + b.places,
      }

/** To so many places. What is left over is cut off. */
export function divide(a: Decimal, b: Decimal, places = 18): Decimal {
  // Give the dividend exactly this many more places than the divisor.
  const wide = Math.max(a.places, b.places + places)
  return { digits: at(a, wide) / at(b, wide - places), places }
}

/** Divide to at most this many places and omit trailing fractional zeros. */
export function quotient(a: Decimal, b: Decimal, places: number): string {
  const scale = width(a, b)
  const top = at(a, scale)
  const bottom = at(b, scale)
  // For a whole price we need neither the extra scale nor its trailing zeros.
  if (top % bottom === 0n) return String(top / bottom)
  return writeDecimal(divide(a, b, places))
}

/**
 * The multiple of `step` next to it. Only for numbers above zero.
 * Return the original object exactly when it already fits. The order checks
 * below use this to reject a change without another comparison of bigints.
 */
export function toStep(value: Decimal, step: Decimal, how: Rounding): Decimal {
  // For a step like 0.001, anything with at most three places fits.
  if (step.digits === 1n && value.places <= step.places) return value
  const places = width(value, step)
  const wide = at(value, places)
  const size = at(step, places)
  const rest = wide % size
  if (rest === 0n) return value
  const down = wide - rest
  const up =
    rest > 0n && (how === 'up' || (how === 'near' && rest * 2n >= size))
  return { digits: up ? down + size : down, places }
}

export function isMultiple(value: Decimal, step: Decimal): boolean {
  return toStep(value, step, 'down') === value
}

/**
 * How many digits after the point a price of this height may have. Below zero
 * it is so many zeros before the point.
 */
function placesOf(price: Decimal, rule: PriceRule): number {
  const places = rule.decimals ?? Infinity
  if (rule.figures === undefined) return places
  // Digits before the point, or minus the zeros right after it.
  const height = String(price.digits).length - price.places
  const left = rule.figures - height
  return Math.min(places, rule.wholeToo ? left : Math.max(0, left))
}

const stepOf = (places: number): Decimal =>
  places < 0 ? { digits: power(-places), places: 0 } : { digits: 1n, places }

const isAtTheEnd = (price: Decimal, { below }: PriceRule): boolean =>
  below !== undefined && compare(price, decimal(below)) >= 0

/**
 * The price nearest to this one that an exchange takes. One that is too high
 * for its market stays as it is, for the order to be refused with.
 */
export function fitPrice(
  price: Decimal,
  rule: PriceRule,
  how: Rounding,
): Decimal {
  const { below, ladder } = rule
  const fit = fitStep(price, rule, how)
  if (below === undefined || !isAtTheEnd(fit, rule)) return fit
  // What is left under it would be another price, or a worse one.
  if (how === 'up' || isAtTheEnd(price, rule)) return price
  const end = decimal(below)
  const top = ladder?.find(({ from }) => compare(end, decimal(from)) > 0)
  const { step } = top ?? rule
  return step === undefined ? fit : minus(end, decimal(step))
}

function fitStep(price: Decimal, rule: PriceRule, how: Rounding): Decimal {
  const places = placesOf(price, rule)
  const short = Number.isFinite(places)
    ? toStep(price, stepOf(places), how)
    : price
  const rung = rule.ladder?.find(
    ({ from }) => compare(short, decimal(from)) >= 0,
  )
  const { step } = rung ?? rule
  return step === undefined ? short : toStep(short, decimal(step), how)
}

// Rounding down at either step can only lower the price. Once it is below
// the ceiling, it fits if both steps leave it alone.
export const isPrice = (price: Decimal, rule: PriceRule): boolean =>
  !isAtTheEnd(price, rule) && price === fitStep(price, rule, 'down')
