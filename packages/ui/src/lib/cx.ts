/** A class list item. `null`, `undefined`, `false` and empty strings are left out. */
type ClassValue = string | null | undefined | false | ReadonlyArray<ClassValue>;

const flatten = (value: ClassValue): ReadonlyArray<string> => {
  if (typeof value === "string") {
    return value === "" ? [] : [value];
  }
  return Array.isArray(value) ? value.flatMap(flatten) : [];
};

/** Joins class names in order, the same as a HEEx `class={[...]}` list. */
export const cx = (...values: ReadonlyArray<ClassValue>): string =>
  values.flatMap(flatten).join(" ");
