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
  ["d9be051ff5439a301162681fdf644a31d369a9c3", "Archivo variable, weight 700 to 800, Latin (OFL)"],
  ["cf9c7b94b8e91c13651aba4c23d8c12cf875cd26", "Archivo 800, static instance, Latin (OFL)"],
  ["b54813aded9533447d5e4dbdf5237e413f9ba161", "Archivo 700, static instance, Latin (OFL)"],
]);

/**
 * The Clash Display files that the product used: the official Fontshare files of the former
 * install-time download, and the Elixir copy in `priv/static`. The values are the Git object ID of
 * each file and `base64Signature` of its first 42 bytes. They hold no glyph data. The guard keeps
 * working without the files, for example in the public export, which has no `priv/static`.
 */
export const CLASH_DISPLAY_FILES: ReadonlyArray<{
  readonly name: string;
  readonly object: string;
  readonly base64Signature: string;
}> = [
  {
    name: "official archive, ClashDisplay-Bold.otf",
    object: "d6f7c2dbb63c70fa2d0f8733fb2a71d5af068650",
    base64Signature: "T1RUTwAMAIAAAwBAQ0ZGIB+ZqQgAAArgAABDRUdERUYjliJOAABOKAAA",
  },
  {
    name: "official archive, ClashDisplay-Bold.woff2",
    object: "ca0c55cc90c2042bda2cee77f47ce693e8d50a1d",
    base64Signature: "d09GMk9UVE8AADxEAAwAAAAAYrwAADv0AAEAAAAAAAAAAAAAAAAAAAAA",
  },
  {
    name: "official archive, ClashDisplay-Medium.woff2",
    object: "0de13efb688ea3e30916aede825449493796ba95",
    base64Signature: "d09GMk9UVE8AAEEwAAwAAAAAaigAAEDgAAEAAAAAAAAAAAAAAAAAAAAA",
  },
  {
    name: "official archive, ClashDisplay-Regular.woff2",
    object: "66fb2e7e2bd8dcb31c9c8dd28822691ae309ce1c",
    base64Signature: "d09GMk9UVE8AAECcAAwAAAAAaVgAAEBJAAEAAAAAAAAAAAAAAAAAAAAA",
  },
  {
    name: "official archive, ClashDisplay-Semibold.woff2",
    object: "83ae6afe2168a09e906a800f75c2e0759ed35222",
    base64Signature: "d09GMk9UVE8AAEDAAAwAAAAAaewAAEBuAAEAAAAAAAAAAAAAAAAAAAAA",
  },
  {
    name: "Elixir copy, ClashDisplay-Bold.woff2",
    object: "0855d346f9d86adca1941c97504185ee33f5be4b",
    base64Signature: "d09GMk9UVE8AADwYAAwAAAAAYlQAADvIAAEAQgAAAAAAAAAAAAAAAAAA",
  },
  {
    name: "Elixir copy, ClashDisplay-Medium.woff2",
    object: "94460162467542e79341e69d617ddcfaa215603d",
    base64Signature: "d09GMk9UVE8AAEDgAAwAAAAAaawAAECQAAEAQgAAAAAAAAAAAAAAAAAA",
  },
  {
    name: "Elixir copy, ClashDisplay-Regular.woff2",
    object: "32d3523a49f4abdaf6c13ee48812a85de1e810c6",
    base64Signature: "d09GMk9UVE8AAEC0AAwAAAAAaOQAAEBkAAEAQgAAAAAAAAAAAAAAAAAA",
  },
  {
    name: "Elixir copy, ClashDisplay-Semibold.woff2",
    object: "d17b74029c879b6604740cedffbb4630b1658313",
    base64Signature: "d09GMk9UVE8AAECkAAwAAAAAaWgAAEBSAAEAQgAAAAAAAAAAAAAAAAAA",
  },
];

/** This file holds the signatures, so a search for them skips it. */
export const SIGNATURE_FILE = "tooling/fonts/committed-fonts.ts";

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
