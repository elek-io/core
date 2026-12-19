/**
 * `Object.keys` and `Object.entries`, typed to the object's own keys and to
 * the value behind a key that is there.
 *
 * TypeScript widens the key to `string`, because an object may carry keys its
 * type does not mention, and a partial record's value to `| undefined`, which
 * `exactOptionalPropertyTypes` keeps out of a key the object holds. Neither
 * fits the objects Core walks, so each narrowing takes the one assertion
 * here. Only use them on an object Core built from a schema.
 *
 * @see ../../contributing/linting.md
 */

/**
 * `Object.keys` returning the object's own key type instead of `string[]`.
 */
export function keysOf<T extends object>(value: T): Array<keyof T> {
  // The contained assertion this module exists to provide, see the file comment
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return Object.keys(value) as Array<keyof T>;
}

/**
 * `Object.entries` returning the object's own key and value types instead of
 * `[string, T][]`.
 *
 * The value drops `undefined`: an entry is listed only for a key the object
 * holds, and `exactOptionalPropertyTypes` keeps a key it holds from carrying
 * `undefined`. So walking a `Partial<Record<K, V>>` yields `V`, and no call
 * site needs a guard for a value that cannot arrive.
 */
export function entriesOf<T extends object>(
  value: T
): Array<[keyof T, Required<T>[keyof T]]> {
  // The contained assertion this module exists to provide, see the file comment
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return Object.entries(value) as Array<[keyof T, Required<T>[keyof T]]>;
}
