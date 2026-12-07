/**
 * Roving focus rules of the tab bar. A tablist moves with the left and right arrows. A radio group
 * also moves with the up and down arrows. Both support Home and End and wrap at the ends.
 */

export const rovingItemSelector = '[role="tab"], [role="radio"]';

const previousKeys: Readonly<Record<string, ReadonlyArray<string>>> = {
  tab: ["ArrowLeft"],
  radio: ["ArrowLeft", "ArrowUp"],
};

const nextKeys: Readonly<Record<string, ReadonlyArray<string>>> = {
  tab: ["ArrowRight"],
  radio: ["ArrowRight", "ArrowDown"],
};

const keysOf = (
  keys: Readonly<Record<string, ReadonlyArray<string>>>,
  role: string | null,
): ReadonlyArray<string> => keys[role ?? "tab"] ?? keys["tab"] ?? [];

/** The index that gets focus after `key`, or null when the key does not move focus. */
export const nextRovingIndex = (
  key: string,
  current: number,
  count: number,
  role: string | null,
): number | null => {
  if (current < 0 || count === 0) {
    return null;
  }
  const moves: Readonly<Record<string, number>> = { Home: 0, End: count - 1 };
  if (keysOf(previousKeys, role).includes(key)) {
    return (current - 1 + count) % count;
  }
  if (keysOf(nextKeys, role).includes(key)) {
    return (current + 1) % count;
  }
  return moves[key] ?? null;
};

/** The ARIA attribute that marks the chosen item for a role. */
export const selectionAttribute = (role: string | null): "aria-checked" | "aria-selected" =>
  role === "radio" ? "aria-checked" : "aria-selected";
