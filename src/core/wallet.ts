// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Signing with the key of a wallet, for exchanges that live on a chain. The
 * curve and the hash are the audited `@noble` ones, everything else is here.
 *
 * What is signed is "typed data" (https://eips.ethereum.org/EIPS/eip-712): the
 * hash of a record, under the hash of who it is meant for.
 */

import {
  bytesToHex as hex,
  concatBytes as join,
  hexToBytes,
} from '@noble/hashes/utils.js'
import { bytesOf as text } from './hmac'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 } from '@noble/hashes/sha3.js'

/** `type` is one of `PLAIN`, or the name of a record that is inside this one. */
export type TypedField = { name: string; type: string }
export type TypedRecord = {
  type: string
  fields: Array<TypedField>
  values: Record<string, string | bigint | Uint8Array | TypedRecord>
}
/** Who something is signed for. Not everybody has a contract. */
export type TypedDomain = {
  name: string
  version: string
  chainId: bigint
  verifyingContract?: string
}
export type WalletSignature = { r: string; s: string; v: number }

export const hash = (bytes: Uint8Array): Uint8Array => keccak_256(bytes)

export const toHex = (bytes: Uint8Array): string => '0x' + hex(bytes)

export function fromHex(text: string): Uint8Array {
  const digits = text.replace(/^0x/i, '')
  try {
    return hexToBytes(digits)
  } catch {
    throw new Error('Not written in hex')
  }
}

export { join }

/** A whole number in so many bytes, the big end first. */
export function numberBytes(value: number | bigint, size: number): Uint8Array {
  return fromHex(
    BigInt(value)
      .toString(16)
      .padStart(size * 2, '0'),
  )
}

/** Each in 32 bytes, whatever it is. */
const uint = (value: bigint) => numberBytes(value, 32)

const PLAIN: Record<string, (value: any) => Uint8Array> = {
  string: (value: string) => hash(text(value)),
  uint256: uint,
  uint8: uint,
  bytes32: (value: Uint8Array) => value,
  address: (value: string) => join(new Uint8Array(12), fromHex(value)),
}

/** What a record looks like, and after it what those inside of it look like. */
export function typeText(record: TypedRecord): string {
  // Only nested records need a table of type declarations.
  let seen: Map<string, string> | undefined
  const spell = (each: TypedRecord): string => {
    let out = each.type + '('
    let sep = ''
    for (const { type, name } of each.fields) {
      out += sep + type + ' ' + name
      sep = ','
      if (!(type in PLAIN)) {
        const other = each.values[name] as TypedRecord
        ;(seen ??= new Map()).set(other.type, spell(other))
      }
    }
    return out + ')'
  }
  const own = spell(record)
  if (!seen) return own
  return (
    own +
    [...seen.keys()]
      .sort()
      .map((type) => seen!.get(type))
      .join('')
  )
}

export function recordHash(record: TypedRecord): Uint8Array {
  return hash(
    join(
      hash(text(typeText(record))),
      ...record.fields.map(({ name, type }) => {
        const value = record.values[name]
        return type in PLAIN
          ? PLAIN[type](value)
          : recordHash(value as TypedRecord)
      }),
    ),
  )
}

// The names in each of these fixed schemas are in wire order.
// Construct the field descriptions once and share them between signatures.
export function fieldsOf(spec: Record<string, string>): Array<TypedField> {
  return Object.keys(spec).map((name) => ({ name, type: spec[name] }))
}

const STANDARD = /* @__PURE__ */ fieldsOf({
  name: 'string',
  version: 'string',
  chainId: 'uint256',
})
const CONTRACT = [...STANDARD, { name: 'verifyingContract', type: 'address' }]

export function domainHash(domain: TypedDomain): Uint8Array {
  return recordHash({
    type: 'EIP712Domain',
    fields: domain.verifyingContract === undefined ? STANDARD : CONTRACT,
    values: domain,
  })
}

export function typedHash(
  domain: TypedDomain,
  record: TypedRecord,
): Uint8Array {
  return hash(
    join(new Uint8Array([0x19, 0x01]), domainHash(domain), recordHash(record)),
  )
}

/** The address that belongs to a private key, in small letters. */
export function addressOf(privateKey: string): string {
  const point = secp256k1.getPublicKey(fromHex(privateKey), false)
  return toHex(hash(point.slice(1)).slice(-20))
}

/**
 * An address the way people write it: which letters are big says whether
 * somebody made a mistake in it (https://eips.ethereum.org/EIPS/eip-55).
 */
export function checksummed(address: string): string {
  const letters = address.toLowerCase().replace(/^0x/, '')
  const says = toHex(hash(text(letters))).slice(2)
  return `0x${[...letters]
    .map((letter, at) => (says[at] >= '8' ? letter.toUpperCase() : letter))
    .join('')}`
}

/** The same key and hash always give the same signature. */
export function signHash(
  message: Uint8Array,
  privateKey: string,
): WalletSignature {
  const signed = secp256k1.sign(message, fromHex(privateKey), {
    prehash: false,
    format: 'recovered',
  })
  return {
    r: toHex(signed.slice(1, 33)),
    s: toHex(signed.slice(33, 65)),
    v: 27 + signed[0],
  }
}
