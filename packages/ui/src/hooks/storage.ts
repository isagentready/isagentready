/**
 * Web storage access that cannot throw. A browser can block storage, for example in a private
 * window. Each function then gives null or does nothing.
 */

type Kind = "localStorage" | "sessionStorage";

const attempt = <T>(action: () => T): Promise<T | null> =>
  Promise.resolve()
    .then(action)
    .catch(() => null);

export const readStorage = (kind: Kind, key: string): Promise<string | null> =>
  attempt(() => window[kind].getItem(key));

export const writeStorage = (kind: Kind, key: string, value: string): Promise<void> =>
  attempt(() => window[kind].setItem(key, value)).then(() => undefined);

export const takeStorage = (kind: Kind, key: string): Promise<string | null> =>
  attempt(() => {
    const value = window[kind].getItem(key);
    window[kind].removeItem(key);
    return value;
  });
