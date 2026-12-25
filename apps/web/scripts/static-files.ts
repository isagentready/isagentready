/** The general static assets that the web app serves from `apps/web/public`. */
const publicAssets: ReadonlyArray<string> = [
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

/** The files in `apps/web/public` that describe methodology 2027-01 for AI agents. */
export const ownedFiles: ReadonlyArray<string> = ["llms.txt", "llms-full.txt"];

/** The default share image of each site (`SHARE_IMAGE_PATH` of the rendering package). */
export const shareImages: ReadonlyArray<string> = [
  "images/share-card.png",
  "images/share-card-webmcpaudit.png",
];

/** Every static file that the web app serves. */
export const staticFiles: ReadonlyArray<string> = [...publicAssets, ...ownedFiles, ...shareImages];
