/**
 * The favicon proxy for scanned domains. Port of `Isagentready.FaviconCache`.
 *
 * Only a domain with a website row is looked up, so a visitor cannot make the
 * Worker fetch an icon for any host. The website check comes first, as in
 * Phoenix, so an unknown domain costs one D1 query and no R2 read. A stored
 * icon is served from R2. An icon older than 30 days is looked up again, so a
 * new logo of the site shows; the old icon stays when that lookup finds nothing.
 * A failed lookup is stored as a miss for 30 minutes.
 * Each client address may start at most 60 outbound lookups per hour
 * (`favicon-lookup` bucket); after that, a domain without a stored result
 * gets `Deferred` and no request leaves the Worker. Each fetched body must be
 * a raster image whose declared media type matches its magic bytes; SVG and
 * HTML are never served from this origin.
 *
 * Where the request runs: in the Worker, not in the scan runner container.
 * A container start per icon would take one of the four scan instances, and
 * one rankings page loads 25 icons. The Worker applies its own destination
 * policy (`faviconFetch.ts`): three fixed URL templates, HTTPS only, no IP
 * literal, at most 3 redirects with the same rules, 5 seconds, 100 000 bytes.
 */
import { Scanning } from "@isagentready/db/Scanning";
import { RequestQuota } from "../http/frame/rateLimit.ts";
import type { QueryError } from "@isagentready/db/Errors";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";

/** The icon of a domain. */
interface Favicon {
  readonly contentType: string;
  readonly body: Uint8Array;
}

/** One fetched response. */
export interface FetchedIcon {
  readonly status: number;
  readonly contentType: string | undefined;
  readonly body: Uint8Array;
}

/** A stored icon and the time in milliseconds when it was stored. */
export interface StoredFavicon {
  readonly body: Uint8Array;
  readonly storedAt: number;
}

/** The R2 storage of the icons and of the misses (`favicons/<domain>`). */
export class FaviconStore extends Context.Service<
  FaviconStore,
  {
    readonly get: (domain: string) => Effect.Effect<Option.Option<StoredFavicon>>;
    readonly put: (domain: string, icon: Favicon) => Effect.Effect<void>;
    /** The time in milliseconds until a stored miss of the domain counts. */
    readonly missUntil: (domain: string) => Effect.Effect<Option.Option<number>>;
    readonly putMiss: (domain: string, until: number) => Effect.Effect<void>;
  }
>()("@isagentready/api/FaviconStore") {}

/** The outbound fetch of one icon URL, with the destination policy of the Worker. */
export class FaviconFetcher extends Context.Service<
  FaviconFetcher,
  { readonly fetch: (url: string) => Effect.Effect<Option.Option<FetchedIcon>> }
>()("@isagentready/api/FaviconFetcher") {}

const MISS_TTL_MS = 30 * 60 * 1000;

/** The age in milliseconds after which a stored icon is looked up again. */
const REFRESH_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

/** Outbound lookups per client address and hour. One lookup asks at most 3 sources. */
const LOOKUPS_PER_HOUR = 60;

/** Raster types only. SVG can embed script; anything else must never echo from this origin. */
const ALLOWED_TYPES: ReadonlyArray<string> = [
  "image/png",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/ico",
  "image/icon",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
];

const ICON_TYPES: ReadonlyArray<string> = [
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/ico",
  "image/icon",
];

const startsWith = (body: Uint8Array, bytes: ReadonlyArray<number>, offset = 0): boolean =>
  body.length >= offset + bytes.length &&
  Arr.every(bytes, (byte, index) => body[offset + index] === byte);

const ascii = (text: string): ReadonlyArray<number> =>
  Arr.fromIterable(new TextEncoder().encode(text));

/** `sniff_content_type/1`: the image type of the magic bytes, or `application/octet-stream`. */
export const sniffContentType = (body: Uint8Array): string => {
  if (startsWith(body, [0x89, ...ascii("PNG\r\n"), 0x1a, 0x0a])) {
    return "image/png";
  }
  if (startsWith(body, [0xff, 0xd8, 0xff])) {
    return "image/jpeg";
  }
  if (startsWith(body, ascii("GIF87a")) || startsWith(body, ascii("GIF89a"))) {
    return "image/gif";
  }
  if (startsWith(body, ascii("RIFF")) && startsWith(body, ascii("WEBP"), 8)) {
    return "image/webp";
  }
  if (startsWith(body, ascii("ftypavif"), 4)) {
    return "image/avif";
  }
  if (startsWith(body, [0x00, 0x00, 0x01, 0x00])) {
    return "image/x-icon";
  }
  return startsWith(body, ascii("BM")) ? "image/bmp" : "application/octet-stream";
};

/** `validate_favicon_response/2`: the declared type must be raster and match the magic bytes. */
export const validateFavicon = (
  contentType: string | undefined,
  body: Uint8Array,
): Option.Option<string> => {
  if (contentType === undefined) {
    return Option.none();
  }
  const declared = Str.toLowerCase(Str.trim(Str.split(contentType, ";")[0] ?? ""));
  const sniffed = sniffContentType(body);
  if (!ALLOWED_TYPES.includes(declared) || sniffed === "application/octet-stream") {
    return Option.none();
  }
  const matches = sniffed === "image/x-icon" ? ICON_TYPES.includes(declared) : declared === sniffed;
  return matches ? Option.some(sniffed) : Option.none();
};

const ASCII_DOMAIN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/u;
const FORBIDDEN_HOST_CHAR = /[\p{Cc}\s/?#@:\\[\]%_]/u;
const LABEL_SEPARATOR = /[.。\uFF0E\uFF61]/u;

/** The ASCII (punycode) host of a lowercase Unicode or ASCII domain, or `None`. */
export const toAsciiHost = (domain: string): Option.Option<string> => {
  if (domain.length > 253 || FORBIDDEN_HOST_CHAR.test(domain)) {
    return Option.none();
  }
  const labels = Str.split(domain, LABEL_SEPARATOR);
  if (
    labels.length < 2 ||
    !Arr.every(
      labels,
      (label) => label !== "" && !Str.startsWith(label, "-") && !Str.endsWith(label, "-"),
    )
  ) {
    return Option.none();
  }
  return Option.liftThrowable((host: string) => new URL(`https://${host}`))(domain).pipe(
    Option.filter(
      (parsed) =>
        parsed.pathname === "/" &&
        parsed.search === "" &&
        parsed.hash === "" &&
        parsed.port === "" &&
        parsed.username === "" &&
        parsed.password === "" &&
        parsed.hostname.length <= 253 &&
        ASCII_DOMAIN.test(parsed.hostname),
    ),
    Option.map((parsed) => parsed.hostname),
  );
};

/** The sources of `fetch_and_persist/2`, in order. */
const sources = (host: string): ReadonlyArray<string> => [
  `https://www.google.com/s2/favicons?domain=${host}&sz=64`,
  `https://icons.duckduckgo.com/ip3/${host}.ico`,
  `https://${host}/favicon.ico`,
];

const fetchFirst = (
  asciiHost: string,
): Effect.Effect<Option.Option<Favicon>, never, FaviconFetcher> =>
  Effect.gen(function* () {
    const fetcher = yield* FaviconFetcher;
    for (const url of sources(asciiHost)) {
      const fetched = yield* fetcher.fetch(url);
      if (Option.isSome(fetched) && fetched.value.status === 200 && fetched.value.body.length > 0) {
        const type = validateFavicon(fetched.value.contentType, fetched.value.body);
        if (Option.isSome(type)) {
          return Option.some({ contentType: type.value, body: fetched.value.body });
        }
      }
    }
    return Option.none();
  });

interface LookupTarget {
  readonly storageKey: string;
  readonly asciiHost: string;
}

const resolveLookupTarget = (
  domain: string,
): Effect.Effect<Option.Option<LookupTarget>, QueryError, Scanning> =>
  Effect.gen(function* () {
    const asciiHost = toAsciiHost(domain);
    if (Option.isNone(asciiHost)) {
      return Option.none();
    }
    const candidates =
      asciiHost.value === domain
        ? [domain, `${domain}.`]
        : [domain, `${domain}.`, asciiHost.value, `${asciiHost.value}.`];
    const scanning = yield* Scanning;
    const existing = yield* scanning.existingWebsiteDomains(candidates);
    if (existing.includes(domain) || existing.includes(`${domain}.`)) {
      return Option.some({ storageKey: domain, asciiHost: asciiHost.value });
    }
    if (
      asciiHost.value !== domain &&
      (existing.includes(asciiHost.value) || existing.includes(`${asciiHost.value}.`))
    ) {
      return Option.some({ storageKey: asciiHost.value, asciiHost: asciiHost.value });
    }
    return Option.none();
  });

type FaviconResult =
  | { readonly _tag: "Found"; readonly icon: Favicon }
  | { readonly _tag: "NotFound" }
  | { readonly _tag: "UnknownDomain" }
  | { readonly _tag: "Deferred" };

/**
 * `get/2` for a lowercase, valid domain. `client` is the address of the
 * visitor: the key of the outbound lookup limit.
 */
export const getFavicon = (
  domain: string,
  client: string,
): Effect.Effect<
  FaviconResult,
  QueryError,
  FaviconStore | FaviconFetcher | Scanning | RequestQuota
> =>
  Effect.gen(function* () {
    const target = yield* resolveLookupTarget(domain);
    if (Option.isNone(target)) {
      return { _tag: "UnknownDomain" } as const;
    }
    const { storageKey, asciiHost } = target.value;
    const store = yield* FaviconStore;
    const now = yield* Clock.currentTimeMillis;
    const stored = Option.flatMap(yield* store.get(storageKey), (value) => {
      const type = value.body.length > 0 ? sniffContentType(value.body) : "";
      return type === "" || type === "application/octet-stream"
        ? Option.none()
        : Option.some({ icon: { contentType: type, body: value.body }, storedAt: value.storedAt });
    });
    if (Option.isSome(stored) && now - stored.value.storedAt < REFRESH_AFTER_MS) {
      return { _tag: "Found", icon: stored.value.icon } as const;
    }
    // Without a new icon, an old stored icon is better than none.
    const fallback: FaviconResult = Option.match(stored, {
      onNone: () => ({ _tag: "NotFound" }) as const,
      onSome: (value) => ({ _tag: "Found", icon: value.icon }) as const,
    });
    const miss = yield* store.missUntil(storageKey);
    if (Option.isSome(miss) && miss.value > now) {
      return fallback;
    }
    const quota = yield* RequestQuota;
    const lookup = yield* quota.hit(`favicon-lookup:${client}`, LOOKUPS_PER_HOUR);
    if (lookup._tag === "Denied") {
      return Option.isSome(stored) ? fallback : ({ _tag: "Deferred" } as const);
    }
    const fetched = yield* fetchFirst(asciiHost);
    if (Option.isNone(fetched)) {
      yield* store.putMiss(storageKey, now + MISS_TTL_MS);
      return fallback;
    }
    yield* store.put(storageKey, fetched.value);
    return { _tag: "Found", icon: fetched.value } as const;
  });
