import archivoVariable from "./fonts/archivo/Archivo-Variable.woff2?url";
import dmSansVariable from "./fonts/dm-sans/DMSans-Variable.woff2?url";
import dmSansVariableItalic from "./fonts/dm-sans/DMSans-Variable-Italic.woff2?url";

/**
 * Self-hosted font URLs used above the fold on every page. Preloading them from the document head
 * starts the download before the stylesheet finishes parsing.
 */
export const preloadFontUrls: ReadonlyArray<string> = [archivoVariable, dmSansVariable];

/**
 * The italic DM Sans file. Blog posts with italic text preload it: DM Sans uses
 * `font-display: optional`, so the browser uses a file only when it arrives very soon after the
 * first use.
 */
export const italicBodyFontUrl: string = dmSansVariableItalic;
