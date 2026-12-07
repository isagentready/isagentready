/**
 * The font files of the rendered outputs. `fonts/README.md` gives the source and the licence of
 * each. The DM Sans files are in `packages/rendering/fonts/`. The Clash Display files are in the
 * download cache (`tooling/fonts/fetch-fonts.ts`), because the repository may not hold them.
 */
export const FONT_FILES: ReadonlyArray<{
  readonly name: string;
  readonly source: "cache" | "package";
}> = [
  { name: "ClashDisplay-Bold.woff2", source: "cache" },
  { name: "ClashDisplay-Semibold.woff2", source: "cache" },
  { name: "ClashDisplay-Medium.woff2", source: "cache" },
  { name: "ClashDisplay-Bold.otf", source: "cache" },
  { name: "DMSans-Variable.woff2", source: "package" },
  { name: "DMSans-Medium.ttf", source: "package" },
  { name: "DMSans-Bold.ttf", source: "package" },
];
