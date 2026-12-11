export { m } from "./paraglide/messages.js";
export {
  baseLocale,
  getLocale,
  isLocale,
  locales,
  overwriteGetLocale,
  type Locale,
} from "./paraglide/runtime.js";
export { localeFromPath, preferredLocale, readClientPathFrom } from "./locale.ts";
export { domains, messageId, type Domain } from "./message-id.ts";
