import clashDisplayBold from "../../../../.cache/fonts/clash-display/ClashDisplay-Bold.woff2?url";
import dmSansVariable from "./fonts/dm-sans/DMSans-Variable.woff2?url";

/**
 * Self-hosted font URLs used above the fold on every page. Preloading them from the document head
 * starts the download before the stylesheet finishes parsing.
 */
export const preloadFontUrls: ReadonlyArray<string> = [clashDisplayBold, dmSansVariable];
