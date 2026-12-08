/**
 * Sets `font-display: block` on each font face of a stylesheet. The site uses `optional`: a font
 * that arrives late is not used in that document. A screenshot comparison must not depend on the
 * timing of a font request, so the screenshot server serves the stylesheets with `block`. Then
 * `document.fonts.ready` means that the text uses the real fonts. The pattern matches only the
 * descriptor, not the `--font-display` variable or a `font-display` utility class.
 */
export const blockingFonts = (css: string): string =>
  css.replace(
    /(^|[;{\s])font-display:\s*(?:auto|block|swap|fallback|optional)\b/g,
    "$1font-display:block",
  );
