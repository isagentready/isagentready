/**
 * Lookup of a message by its identifier at run time.
 *
 * The scanner returns message identifiers with bindings. The page that shows a
 * scan result translates them here. This module imports every message, so a
 * bundler cannot remove unused messages from a bundle that imports it. Import it
 * only in server code or in a lazy chunk.
 */
import * as messages from "./paraglide/messages/_index.js";
import type { Locale } from "./paraglide/runtime.js";

export type Bindings = Readonly<Record<string, string | number>>;

type MessageFunction = (inputs: Bindings, options?: { locale?: Locale }) => string;

const isMessageFunction = (value: unknown): value is MessageFunction => typeof value === "function";

/**
 * Translates the message with the identifier `id`. Returns null for an unknown identifier.
 * Without `locale`, the message uses the locale of the current request or page.
 */
export const translate = (id: string, bindings: Bindings = {}, locale?: Locale): string | null => {
  const message: unknown = Reflect.get(messages, id);
  if (!isMessageFunction(message)) {
    return null;
  }
  return locale === undefined ? message(bindings) : message(bindings, { locale });
};
