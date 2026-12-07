/**
 * The markup shape of rendered output: each tag name and each attribute
 * name. A value of a scanned site is always escaped, so every `<` in the
 * output starts a tag of the template.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

interface MarkupShape {
  readonly tags: ReadonlyArray<string>;
  readonly attributes: ReadonlyArray<string>;
  /** Each value of `href`, `src`, `xlink:href`, `srcset`, `action` and `formaction`. */
  readonly references: ReadonlyArray<string>;
}

const TAG = /<\/?([A-Za-z][\w:-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*\/?>/g;
const ATTRIBUTE = /([\w:-]+)(?:="([^"]*)")?/g;
const REFERENCE_NAMES = ["href", "src", "xlink:href", "srcset", "action", "formaction"];

export const markupShape = (markup: string): MarkupShape => {
  const tags = Arr.fromIterable(Str.matchAll(TAG)(markup));
  const attributes = Arr.flatMap(tags, (tag) =>
    Arr.map(Arr.fromIterable(Str.matchAll(ATTRIBUTE)(tag[2] ?? "")), (attribute) => ({
      name: Str.toLowerCase(attribute[1] ?? ""),
      value: attribute[2] ?? "",
    })),
  );
  return {
    tags: Arr.dedupe(Arr.map(tags, (tag) => Str.toLowerCase(tag[1] ?? ""))),
    attributes: Arr.dedupe(Arr.map(attributes, (attribute) => attribute.name)),
    references: Arr.map(
      Arr.filter(attributes, (attribute) => Arr.contains(REFERENCE_NAMES, attribute.name)),
      (attribute) => attribute.value,
    ),
  };
};

/** The members of `values` that `allowed` does not hold. */
export const outside = (
  values: ReadonlyArray<string>,
  allowed: ReadonlyArray<string>,
): ReadonlyArray<string> => Arr.filter(values, (value) => !Arr.contains(allowed, value));

/** Each `<` that does not start a well-formed tag or the doctype. */
export const strayAngles = (markup: string): number =>
  Str.split("<")(Str.replaceAll("<!DOCTYPE html>", "")(Str.replace(TAG, "")(markup))).length - 1;

/** The text of the `<style>` elements and of each `style` attribute. */
export const cssOf = (markup: string): string =>
  Arr.join(
    [
      ...Arr.map(
        Arr.fromIterable(Str.matchAll(/<style>([\s\S]*?)<\/style>/g)(markup)),
        (match) => match[1] ?? "",
      ),
      ...Arr.map(
        Arr.fromIterable(Str.matchAll(/ style="([^"]*)"/g)(markup)),
        (match) => match[1] ?? "",
      ),
    ],
    "\n",
  );

const HIDDEN: ReadonlyArray<readonly [number, number]> = [
  [0x00, 0x08],
  [0x0b, 0x0c],
  [0x0e, 0x1f],
  [0x7f, 0x9f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
  [0xfeff, 0xfeff],
  [0xd800, 0xdfff],
];

/** Whether a text holds a C0 control (other than tab, line feed and carriage return), a bidi control, a zero-width character or a lone surrogate. */
export const hasHiddenCharacters = (text: string): boolean =>
  Arr.some(Arr.fromIterable(text), (character) => {
    const code = Option.getOrElse(Str.codePointAt(0)(character), () => 0);
    return Arr.some(HIDDEN, ([first, last]) => code >= first && code <= last);
  });
