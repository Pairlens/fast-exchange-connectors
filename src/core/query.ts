// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

type Fields = Record<string, string | number | boolean | undefined>

/**
 * These exchanges sign the exact order and spelling of the fields. Only
 * values need escaping. A space is %20 and an omitted field leaves no trace.
 */
export function fields(about: Fields): string {
  let text = ''
  for (const name of Object.keys(about)) {
    const value = about[name]
    if (value !== undefined) {
      if (text) text += '&'
      text += name + '=' + encodeURIComponent(value)
    }
  }
  return text
}

export function query(path: string, about: Fields): string {
  const said = fields(about)
  return said ? path + '?' + said : path
}
