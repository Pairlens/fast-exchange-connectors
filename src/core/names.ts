// Copyright (c) 2026 Juan Ignacio Molina Estrada
// SPDX-License-Identifier: MIT
/**
 * Remember a bounded number of order ids in insertion order. Updating a
 * value keeps its place. Removing and reinserting it puts it at the end.
 */

export type Recent<T = string> = Map<string, T> & {
  oldest?: MapIterator<string>
}

export function keep<T>(
  all: Recent<T>,
  key: string,
  value: T,
  limit: number,
): void {
  all.set(key, value)
  // A live iterator sees later insertions. Starting at the beginning on
  // each eviction can scan thousands of deleted entries on every order.
  if (all.size > limit) all.delete((all.oldest ??= all.keys()).next().value!)
}
