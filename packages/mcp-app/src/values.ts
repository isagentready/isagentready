/** Readers for values that come from the host. The browser code imports no Effect. */

export type Fields = Readonly<Record<string, unknown>>;

export const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The value when it is an object, or an empty object. */
export const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});

export const listOf = (value: unknown): ReadonlyArray<unknown> =>
  Array.isArray(value) ? value : [];

/** The value when it is a string, or `null`. */
export const stringOf = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

/** The value when it is a finite number, or `null`. */
export const numberOf = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/** The value when it is an integer, or `null`. */
export const integerOf = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) ? value : null;
