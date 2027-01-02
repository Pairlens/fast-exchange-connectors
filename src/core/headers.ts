// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT

/** Add an ordinary JSON content type to the fresh record of authentication
 * headers in place. Custom headers still come first and cannot override the
 * signature. The original request remains reusable on a retry. */
export function signedHeaders(
  headers: Record<string, string> | undefined,
  auth: Record<string, string>,
): Record<string, string> {
  if (!headers) return auth
  const keys = Object.keys(headers)
  if (keys.length === 1 && keys[0] === 'Content-Type') {
    auth['Content-Type'] = headers['Content-Type']
    return auth
  }
  return { ...headers, ...auth }
}
