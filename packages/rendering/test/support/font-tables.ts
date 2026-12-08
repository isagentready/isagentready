/**
 * A small reader of the `cmap` and `hmtx` tables of a TrueType or OpenType file. The tests use it
 * to prove that each character of a rendered text has a glyph in the font that draws it, and to
 * check the advance widths of the fit tables.
 */
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Str from "effect/String";

interface Tables {
  readonly view: DataView;
  readonly offsets: ReadonlyMap<string, number>;
}

const tablesOf = (bytes: Uint8Array): Tables => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(4);
  const offsets = new Map<string, number>();
  for (let index = 0; index < count; index += 1) {
    const record = 12 + index * 16;
    const tag = String.fromCharCode(
      view.getUint8(record),
      view.getUint8(record + 1),
      view.getUint8(record + 2),
      view.getUint8(record + 3),
    );
    offsets.set(tag, view.getUint32(record + 8));
  }
  return { view, offsets };
};

const format4 = (view: DataView, start: number, map: Map<number, number>): void => {
  const segments = view.getUint16(start + 6) / 2;
  const ends = start + 14;
  const starts = ends + segments * 2 + 2;
  const deltas = starts + segments * 2;
  const ranges = deltas + segments * 2;
  for (let segment = 0; segment < segments; segment += 1) {
    const end = view.getUint16(ends + segment * 2);
    const first = view.getUint16(starts + segment * 2);
    const delta = view.getInt16(deltas + segment * 2);
    const rangeAt = ranges + segment * 2;
    const range = view.getUint16(rangeAt);
    for (let code = first; code <= end && code !== 0xffff; code += 1) {
      const glyph =
        range === 0
          ? (code + delta) & 0xffff
          : view.getUint16(rangeAt + range + (code - first) * 2);
      const mapped = range === 0 || glyph === 0 ? glyph : (glyph + delta) & 0xffff;
      if (mapped !== 0) {
        map.set(code, mapped);
      }
    }
  }
};

const format12 = (view: DataView, start: number, map: Map<number, number>): void => {
  const groups = view.getUint32(start + 12);
  for (let group = 0; group < groups; group += 1) {
    const at = start + 16 + group * 12;
    const first = view.getUint32(at);
    const last = view.getUint32(at + 4);
    const glyph = view.getUint32(at + 8);
    for (let code = first; code <= last; code += 1) {
      map.set(code, glyph + code - first);
    }
  }
};

const codeOf = (character: string): number =>
  Option.getOrElse(Str.codePointAt(0)(character), () => 0);

/** The glyph id of each code point that the font maps. */
const characterMap = (bytes: Uint8Array): ReadonlyMap<number, number> => {
  const { view, offsets } = tablesOf(bytes);
  const cmap = offsets.get("cmap") ?? 0;
  const map = new Map<number, number>();
  const subtables = view.getUint16(cmap + 2);
  for (let index = 0; index < subtables; index += 1) {
    const start = cmap + view.getUint32(cmap + 4 + index * 8 + 4);
    const format = view.getUint16(start);
    if (format === 4) {
      format4(view, start, map);
    } else if (format === 12) {
      format12(view, start, map);
    }
  }
  return map;
};

/** The code points of `text` that the font has no glyph for. */
export const missingCharacters = (bytes: Uint8Array, text: string): ReadonlyArray<string> => {
  const map = characterMap(bytes);
  return Arr.filter(
    Arr.dedupe(Arr.fromIterable(text)),
    (character) => !/\s/u.test(character) && !map.has(codeOf(character)),
  );
};

/** The advance width of a character, in em. */
export const advanceOf = (bytes: Uint8Array, character: string): number | null => {
  const { view, offsets } = tablesOf(bytes);
  const glyph = characterMap(bytes).get(codeOf(character));
  if (glyph === undefined) {
    return null;
  }
  const head = offsets.get("head") ?? 0;
  const hhea = offsets.get("hhea") ?? 0;
  const hmtx = offsets.get("hmtx") ?? 0;
  const unitsPerEm = view.getUint16(head + 18);
  const metrics = view.getUint16(hhea + 34);
  const index = Math.min(glyph, metrics - 1);
  return view.getUint16(hmtx + index * 4) / unitsPerEm;
};

/** The `usWeightClass` of the `OS/2` table, or `null` when the file has no `OS/2` table. */
export const weightClassOf = (bytes: Uint8Array): number | null => {
  const { view, offsets } = tablesOf(bytes);
  const start = offsets.get("OS/2");
  return start === undefined ? null : view.getUint16(start + 4);
};
