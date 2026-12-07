/**
 * The validators of the tool server functions. TanStack Start runs them on
 * the data of a call after the pipeline bounded its body to 1 MiB. Each
 * validator bounds its work again: a call has at most `maxPairs` form
 * fields, and a field is cut before any pass over its characters.
 */
import { isLocale, type Locale } from "@isagentready/i18n";
import { fieldNames, llmsFieldLimits, type LlmsFields, type ToolKind } from "./view.ts";

export type ToolCall = {
  readonly kind: ToolKind;
  readonly locale: Locale;
  readonly fields: ReadonlyArray<readonly [string, string]>;
};

/** The most form fields of a call. The largest tool form has 4 fields. */
const maxPairs = 16;

/** The most UTF-16 code units of all form fields of a call. */
const maxCallUnits = 1024 * 1024;

const isKind = (value: unknown): value is ToolKind =>
  value === "robots" || value === "llms" || value === "structured-data";

const isPair = (value: unknown): value is readonly [string, string] =>
  Array.isArray(value) &&
  value.length === 2 &&
  typeof value[0] === "string" &&
  typeof value[1] === "string";

/** A property of an unknown value, or `undefined`. */
const field = (input: unknown, name: string): unknown =>
  typeof input === "object" && input !== null ? Reflect.get(input, name) : undefined;

/** The form fields of a call, or `null` for another shape, too many fields or too many units. */
const callFields = (value: unknown): ReadonlyArray<readonly [string, string]> | null => {
  if (!Array.isArray(value) || value.length > maxPairs || !value.every(isPair)) {
    return null;
  }
  const size = value.reduce((total, [name, text]) => total + name.length + text.length, 0);
  return size > maxCallUnits ? null : value;
};

/** The form of a `runTool` call, or `null` for another shape. */
export const toolCall = (input: unknown): ToolCall | null => {
  const kind = field(input, "kind");
  const locale = field(input, "locale");
  const fields = callFields(field(input, "fields"));
  return isKind(kind) && isLocale(locale) && fields !== null ? { kind, locale, fields } : null;
};

/**
 * The fields of a live update, each cut at its limit of code points. The cut
 * takes at most two code units per code point first, so a long field costs
 * no pass over its whole text. Another shape gives empty fields.
 */
export const llmsFields = (input: unknown): LlmsFields => {
  const value = (name: (typeof fieldNames)[number]): string => {
    const text = field(input, name);
    const limit = llmsFieldLimits[name];
    return typeof text === "string"
      ? Array.from(text.slice(0, limit * 2))
          .slice(0, limit)
          .join("")
      : "";
  };
  return {
    name: value("name"),
    summary: value("summary"),
    details: value("details"),
    sections: value("sections"),
  };
};
