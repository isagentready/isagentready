/** The files of `priv/static` that the web app serves from `apps/web/public` as exact copies. */
export const phoenixFiles: ReadonlyArray<string> = [
  "robots.txt",
  "site.webmanifest",
  "favicon.ico",
  "favicon.svg",
  "favicon-16x16.png",
  "favicon-32x32.png",
  "favicon-96x96.png",
  "apple-touch-icon.png",
  "android-chrome-192x192.png",
  "android-chrome-512x512.png",
  "images/og-default.png",
  "images/logo.svg",
  "images/bart-waardenburg.jpeg",
  "tools/discoverability-probe.mjs",
];

/**
 * The files in `apps/web/public` that the web app owns. They describe methodology 2027-01, the
 * version of every new scan; Phoenix keeps its own copies for methodology 2026-10-30.
 */
export const ownedFiles: ReadonlyArray<string> = ["llms.txt", "llms-full.txt"];

/** The default share image of each site (`SHARE_IMAGE_PATH` of the rendering package). */
export const shareImages: ReadonlyArray<string> = [
  "images/share-card.png",
  "images/share-card-webmcpaudit.png",
];

/** Every static file that the web app serves. */
export const staticFiles: ReadonlyArray<string> = [...phoenixFiles, ...ownedFiles, ...shareImages];
