/**
 * Objects for keys from external input (JSON members, header names).
 *
 * A plain `{}` inherits `constructor`, `toString` and `__proto__` from
 * `Object.prototype`. A lookup of such a key then gives an inherited member,
 * and an assignment to `__proto__` changes the prototype. An Elixir map has
 * no inherited keys, so the port uses objects without a prototype.
 */

/** A new empty object without a prototype. */
export const emptyRecord = <A>(): Record<string, A> => Object.create(null);

/** Sets an own property, also for the key `__proto__`. */
export const setOwn = <A>(record: Record<string, A>, key: string, value: A): void => {
  Object.defineProperty(record, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
};
