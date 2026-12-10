/** Favicon helpers. Favicons come from the `/favicon/:domain` proxy of the site, not from a third party. */

/** The URL of the favicon proxy for a domain. */
const faviconUrl = (domain: string): string => `/favicon/${encodeURIComponent(domain)}`;

/** The clean domain of a URL that a person types, or null. The top-level domain has at least two letters. */
export const extractDomain = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim() ?? "";
  const url = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (trimmed === "" || !URL.canParse(url)) {
    return null;
  }
  const clean = new URL(url).hostname.replace(/^(?:www\.)+/, "").replace(/\.$/, "");
  return clean.includes(".") && /\.[a-z]{2,}$/i.test(clean) ? clean : null;
};

/** Loads a favicon into an image. The proxy answers 204 without an icon, which is an error for the image. */
export const loadFavicon = (
  image: HTMLImageElement,
  domain: string,
  callbacks: { readonly onSuccess?: () => void; readonly onError?: () => void } = {},
): void => {
  // One handler at a time: a new load replaces the callbacks of the previous one.
  image.onload = () => callbacks.onSuccess?.();
  image.onerror = () => callbacks.onError?.();
  image.src = faviconUrl(domain);
};
