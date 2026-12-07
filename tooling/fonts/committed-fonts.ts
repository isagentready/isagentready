/**
 * The rules for committed font files. The ITF Free Font License does not allow redistribution of
 * Clash Display, so no committed file outside `priv/static` may hold it. The Elixir copy in
 * `priv/static` goes with the Elixir code in phase 12 of the migration plan.
 *
 * `test/committed-files.test.ts` applies the rules to the Git index.
 */

/** One entry of the Git index: the object ID and the path. */
export type IndexEntry = { readonly object: string; readonly path: string };

/** The Elixir copy. The rules do not apply to it. */
export const ELIXIR_COPY = "priv/static/";

/**
 * The font files that may be committed outside `priv/static`, by Git object ID. Each has the SIL
 * Open Font License (`NOTICE.md`). A new font file needs a licence check and an entry here.
 */
export const ALLOWED_FONT_OBJECTS: ReadonlyMap<string, string> = new Map([
  ["01383d7e5c4340847b8fe4570ad0458e6582989d", "DM Sans variable (OFL)"],
  ["d7898c9627f73364d1e6c40572390c05ce9613e8", "DM Sans variable italic (OFL)"],
  ["2d6e81659c15a2cac03228e54a430224bc45f733", "DM Sans 500, static instance (OFL)"],
  ["fb32fe2b39fe5782768072a8fa89b670b5149095", "DM Sans 700, static instance (OFL)"],
  ["a53d52d6d02cb4a799de8891ab08cbe1fed95cdf", "JetBrains Mono variable (OFL)"],
]);

/** The first four bytes of WOFF2, WOFF, OpenType CFF, TrueType (two forms) and a font collection. */
const FONT_SIGNATURES: ReadonlyArray<ReadonlyArray<number>> = [
  [0x77, 0x4f, 0x46, 0x32], // wOF2
  [0x77, 0x4f, 0x46, 0x46], // wOFF
  [0x4f, 0x54, 0x54, 0x4f], // OTTO
  [0x00, 0x01, 0x00, 0x00],
  [0x74, 0x72, 0x75, 0x65], // true
  [0x74, 0x74, 0x63, 0x66], // ttcf
];

const FONT_EXTENSION = /\.(woff2?|ttf|otf|eot|ttc)$/i;
/** A Clash Display font name, or a file in a `fonts/clash-display/` folder. */
const isClashDisplayPath = (path: string): boolean =>
  /clash[-_ ]?display[^/]*\.(woff2?|ttf|otf|eot|ttc)$/i.test(path) ||
  /(^|\/)fonts\/clash-display\//i.test(path);

/** `true` when the first bytes of a file are the signature of a font file. */
export const hasFontSignature = (head: Uint8Array): boolean =>
  FONT_SIGNATURES.some((signature) => signature.every((byte, index) => head[index] === byte));

/**
 * The base64 form of the first 42 bytes of a file: 56 characters. A `data:` URI or a base64 file
 * with lines of 56 characters or more holds this text. The first 42 bytes of a WOFF2 file hold
 * its sizes, so the text is different for each file.
 */
export const base64Signature = (bytes: Uint8Array): string =>
  Buffer.from(bytes.subarray(0, 42)).toString("base64");

/**
 * The problems of the committed files outside `priv/static`: a Clash Display font path,
 * and a font file that is not in `ALLOWED_FONT_OBJECTS`. `head` gives the first bytes of a file.
 */
export const committedFontProblems = (
  entries: ReadonlyArray<IndexEntry>,
  head: (path: string) => Uint8Array,
): ReadonlyArray<string> =>
  entries
    .filter((entry) => !entry.path.startsWith(ELIXIR_COPY))
    .flatMap((entry) => [
      ...(isClashDisplayPath(entry.path) ? [`${entry.path}: the path names Clash Display`] : []),
      ...((FONT_EXTENSION.test(entry.path) || hasFontSignature(head(entry.path))) &&
      !ALLOWED_FONT_OBJECTS.has(entry.object)
        ? [`${entry.path}: a font file that ALLOWED_FONT_OBJECTS does not list`]
        : []),
    ]);
