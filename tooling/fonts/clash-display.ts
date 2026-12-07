/**
 * Clash Display comes from Fontshare under the ITF Free Font License. The licence does not allow
 * redistribution of the font files, so the repository holds only the SHA-256 of each file.
 * `ensureClashDisplay` downloads the official archive and writes the files to
 * `.cache/fonts/clash-display/`. When the files are there with the correct hashes, it does
 * nothing. `docs/architecture/rendering.md` (section "Fonts") gives the reasons.
 */
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { inflateRawSync } from "node:zlib";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { FetchHttpClient, HttpClient } from "effect/http";

/** The official Clash Display archive of Fontshare. The URL redirects to the ZIP file. */
export const CLASH_DISPLAY_ARCHIVE_URL =
  "https://api.fontshare.com/v2/fonts/download/clash-display";

/** The folder of the web fonts in the archive. */
const WEB_FOLDER = "ClashDisplay_Complete/Fonts/WEB/fonts/";
/** The folder of the OpenType fonts in the archive. */
const OPENTYPE_FOLDER = "ClashDisplay_Complete/Fonts/OTF/";

/**
 * The files that the product uses, with the SHA-256 of the official file (version 1.001). The
 * archive of 2026-12-03 has these bytes.
 *
 * - `web`: a WOFF2 file of the site and the PDF report.
 * - `image`: an OpenType file of the OG card. resvg reads OpenType, not WOFF2, and the licence
 *   does not allow a format conversion, so the card takes the official OpenType file.
 */
export const CLASH_DISPLAY_FILES: ReadonlyArray<{
  readonly name: string;
  readonly use: "web" | "image";
  /** The path of the file in the archive. */
  readonly archivePath: string;
  readonly sha256: string;
}> = [
  {
    name: "ClashDisplay-Regular.woff2",
    use: "web",
    archivePath: `${WEB_FOLDER}ClashDisplay-Regular.woff2`,
    sha256: "83d63947984877131473081b396aa65530f1c8429741bfdd93284a2a67dd3c0c",
  },
  {
    name: "ClashDisplay-Medium.woff2",
    use: "web",
    archivePath: `${WEB_FOLDER}ClashDisplay-Medium.woff2`,
    sha256: "ef1dc0dbd18fcbf8986a8c19bffc40d162b89f6acc95a83d28597841ee4620da",
  },
  {
    name: "ClashDisplay-Semibold.woff2",
    use: "web",
    archivePath: `${WEB_FOLDER}ClashDisplay-Semibold.woff2`,
    sha256: "5271b81f6d403a5accdcee2d3791edd3f7d81b9f71efe121fc399f446dc5b591",
  },
  {
    name: "ClashDisplay-Bold.woff2",
    use: "web",
    archivePath: `${WEB_FOLDER}ClashDisplay-Bold.woff2`,
    sha256: "aee84bf2818acb62280d04e7e1cf5d9d704c6b65e0930385709b9805fe470331",
  },
  {
    name: "ClashDisplay-Bold.otf",
    use: "image",
    archivePath: `${OPENTYPE_FOLDER}ClashDisplay-Bold.otf`,
    sha256: "cbf5670a6d502f6942e74066f945fb2541f0a3ff930145fdf053a76290ac88b6",
  },
];

/** The WOFF2 files of the site. The web build must have each of them and no other. */
export const CLASH_DISPLAY_WEB_FILES: typeof CLASH_DISPLAY_FILES = CLASH_DISPLAY_FILES.filter(
  (file) => file.use === "web",
);

/** The cache folder of the files: `.cache/fonts/clash-display/` in the repository root. */
export const CLASH_DISPLAY_DIRECTORY: string = fileURLToPath(
  new URL("../../.cache/fonts/clash-display/", import.meta.url),
);

/** The archive is 0.8 MB. A larger response is not the archive. */
const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024;
/** Each WOFF2 file is less than 20 KB, and each OpenType file less than 30 KB. */
const MAX_FILE_BYTES = 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 60_000;

/** The download of the archive failed. */
export class FontDownloadError extends Schema.TaggedError<FontDownloadError>()(
  "@isagentready/fonts/FontDownloadError",
  { url: Schema.String, message: Schema.String },
) {}

/** The archive does not have the expected structure. */
class FontArchiveError extends Schema.TaggedError<FontArchiveError>()(
  "@isagentready/fonts/FontArchiveError",
  { message: Schema.String },
) {}

/** A file in the archive has bytes other than the pinned bytes. */
class FontHashMismatch extends Schema.TaggedError<FontHashMismatch>()(
  "@isagentready/fonts/FontHashMismatch",
  { file: Schema.String, expected: Schema.String, actual: Schema.String },
) {}

/** The cache folder cannot be read or written. */
class FontCacheError extends Schema.TaggedError<FontCacheError>()(
  "@isagentready/fonts/FontCacheError",
  { path: Schema.String, message: Schema.String },
) {}

type ClashDisplayError = FontDownloadError | FontArchiveError | FontHashMismatch | FontCacheError;

/** The hexadecimal SHA-256 of `bytes`. */
export const sha256Hex = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

/** Downloads the bytes of `url`. */
export type Download = (url: string) => Effect.Effect<Uint8Array, FontDownloadError>;

/** Downloads the bytes of `url` with the Fetch client of Effect, with a time limit and a size limit. */
export const fetchBytes: Download = (url) =>
  Effect.gen(function* () {
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
    const response = yield* client.get(url);
    const length = Number(response.headers["content-length"] ?? "0");
    if (length > MAX_ARCHIVE_BYTES) {
      return yield* new FontDownloadError({ url, message: `the response has ${length} bytes` });
    }
    const body = yield* response.arrayBuffer;
    if (body.byteLength > MAX_ARCHIVE_BYTES) {
      return yield* new FontDownloadError({
        url,
        message: `the response has ${body.byteLength} bytes`,
      });
    }
    return new Uint8Array(body);
  }).pipe(
    Effect.timeoutOrElse({
      duration: DOWNLOAD_TIMEOUT_MS,
      orElse: () =>
        Effect.fail(
          new FontDownloadError({ url, message: `no response in ${DOWNLOAD_TIMEOUT_MS / 1000} s` }),
        ),
    }),
    Effect.catchTag(["HttpClientError"], (error) =>
      Effect.fail(new FontDownloadError({ url, message: error.message })),
    ),
    Effect.provide(FetchHttpClient.layer),
  );

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_HEADER = 0x04034b50;
const STORED = 0;
const DEFLATED = 8;

type ZipEntry = {
  readonly name: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localHeader: number;
};

const archiveError = (message: string): FontArchiveError => new FontArchiveError({ message });

/** The offset of the end-of-directory record. The record is in the last 65 557 bytes. */
const endOfDirectory = (view: DataView): number => {
  for (
    let offset = view.byteLength - 22;
    offset >= Math.max(0, view.byteLength - 65_557);
    offset--
  ) {
    if (view.getUint32(offset, true) === END_OF_DIRECTORY) {
      return offset;
    }
  }
  return -1;
};

/** The entries of the central directory of a ZIP archive. */
const zipEntries = (
  archive: Uint8Array,
): Effect.Effect<ReadonlyArray<ZipEntry>, FontArchiveError> =>
  Effect.gen(function* () {
    const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
    const end = endOfDirectory(view);
    if (end < 0) {
      return yield* archiveError("the download is not a ZIP archive");
    }
    const count = view.getUint16(end + 10, true);
    const entries: Array<ZipEntry> = [];
    let offset = view.getUint32(end + 16, true);
    for (let index = 0; index < count; index++) {
      if (offset + 46 > archive.byteLength || view.getUint32(offset, true) !== DIRECTORY_ENTRY) {
        return yield* archiveError("the central directory of the ZIP archive is not valid");
      }
      const nameLength = view.getUint16(offset + 28, true);
      const extraLength = view.getUint16(offset + 30, true);
      const commentLength = view.getUint16(offset + 32, true);
      entries.push({
        method: view.getUint16(offset + 10, true),
        compressedSize: view.getUint32(offset + 20, true),
        size: view.getUint32(offset + 24, true),
        localHeader: view.getUint32(offset + 42, true),
        name: new TextDecoder().decode(archive.subarray(offset + 46, offset + 46 + nameLength)),
      });
      offset += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  });

/** The bytes of one file of a ZIP archive. */
export const zipFile = (
  archive: Uint8Array,
  name: string,
): Effect.Effect<Uint8Array, FontArchiveError> =>
  Effect.gen(function* () {
    const entries = yield* zipEntries(archive);
    const entry = entries.find((candidate) => candidate.name === name);
    if (entry === undefined) {
      return yield* archiveError(`the archive has no file ${name}`);
    }
    if (entry.size > MAX_FILE_BYTES) {
      return yield* archiveError(`${name} has ${entry.size} bytes`);
    }
    const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
    const header = entry.localHeader;
    if (header + 30 > archive.byteLength || view.getUint32(header, true) !== LOCAL_HEADER) {
      return yield* archiveError(`the local header of ${name} is not valid`);
    }
    const start =
      header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
    const data = archive.subarray(start, start + entry.compressedSize);
    if (data.byteLength !== entry.compressedSize) {
      return yield* archiveError(`the data of ${name} is incomplete`);
    }
    if (entry.method === STORED) {
      return data;
    }
    if (entry.method !== DEFLATED) {
      return yield* archiveError(`${name} uses the compression method ${entry.method}`);
    }
    return yield* Effect.try({
      try: () => new Uint8Array(inflateRawSync(data, { maxOutputLength: MAX_FILE_BYTES })),
      catch: (cause) => archiveError(`${name} does not decompress: ${String(cause)}`),
    });
  });

/** Gives the names of the files that are absent from `directory` or that have other bytes. */
const staleFiles = (
  directory: string,
): Effect.Effect<ReadonlyArray<string>, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const stale = yield* Effect.forEach(CLASH_DISPLAY_FILES, (file) =>
      fs.readFile(path.join(directory, file.name)).pipe(
        Effect.map((bytes) => (sha256Hex(bytes) === file.sha256 ? null : file.name)),
        Effect.orElseSucceed(() => file.name),
      ),
    );
    return stale.filter((name) => name !== null);
  });

/** What `ensureClashDisplay` did. */
type EnsureResult = "cached" | "downloaded";

/**
 * Makes sure that `directory` holds each file of `CLASH_DISPLAY_FILES` with the pinned bytes.
 * When a file is absent or has other bytes, it downloads the archive, checks each file against
 * its hash, and writes the files. It writes nothing when one hash differs.
 */
export const ensureClashDisplay = (options?: {
  readonly directory?: string;
  readonly download?: Download;
}): Effect.Effect<EnsureResult, ClashDisplayError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const directory = options?.directory ?? CLASH_DISPLAY_DIRECTORY;
    const download = options?.download ?? fetchBytes;
    if ((yield* staleFiles(directory)).length === 0) {
      return "cached";
    }
    const archive = yield* download(CLASH_DISPLAY_ARCHIVE_URL);
    const files = yield* Effect.forEach(CLASH_DISPLAY_FILES, (file) =>
      Effect.gen(function* () {
        const bytes = yield* zipFile(archive, file.archivePath);
        const actual = sha256Hex(bytes);
        if (actual !== file.sha256) {
          return yield* new FontHashMismatch({ file: file.name, expected: file.sha256, actual });
        }
        return { name: file.name, bytes };
      }),
    );
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const cacheError = (target: string) => (cause: unknown) =>
      new FontCacheError({ path: target, message: String(cause) });
    yield* fs
      .makeDirectory(directory, { recursive: true })
      .pipe(Effect.mapError(cacheError(directory)));
    yield* Effect.forEach(files, (file) => {
      const target = path.join(directory, file.name);
      // Each run has its own temporary name, so two runs at the same time do not share one file.
      const temporary = `${target}.${randomUUID()}.tmp`;
      return fs
        .writeFile(temporary, file.bytes)
        .pipe(Effect.andThen(fs.rename(temporary, target)), Effect.mapError(cacheError(target)));
    });
    return "downloaded";
  });

/** A message for a person: what failed and what to do. */
export const describeError = (error: ClashDisplayError): string => {
  const prefix = "Clash Display fonts:";
  const fix = `Run \`node tooling/fonts/fetch-fonts.ts\` with network access. The files go to ${CLASH_DISPLAY_DIRECTORY}.`;
  switch (error._tag) {
    case "@isagentready/fonts/FontDownloadError":
      return `${prefix} the download of ${error.url} failed: ${error.message}. ${fix}`;
    case "@isagentready/fonts/FontArchiveError":
      return `${prefix} the archive of ${CLASH_DISPLAY_ARCHIVE_URL} is not usable: ${error.message}. Fontshare possibly changed the archive. Do not use another font: update CLASH_DISPLAY_FILES only after a visual comparison.`;
    case "@isagentready/fonts/FontHashMismatch":
      return `${prefix} ${error.file} from ${CLASH_DISPLAY_ARCHIVE_URL} has the SHA-256 ${error.actual}, not ${error.expected}. Fontshare possibly changed the font. Do not use another font: update CLASH_DISPLAY_FILES only after a visual comparison.`;
    case "@isagentready/fonts/FontCacheError":
      return `${prefix} ${error.path} cannot be written: ${error.message}.`;
    default: {
      const unreachable: never = error;
      return unreachable;
    }
  }
};

/**
 * Runs `ensureClashDisplay` for a build step that does not use Effect. It gives the message of
 * `describeError`, or `null` when the files are current.
 */
export const ensureClashDisplayForBuild = (): Promise<string | null> =>
  Effect.runPromise(
    ensureClashDisplay().pipe(
      Effect.as(null),
      Effect.catch((error) => Effect.succeed(describeError(error))),
      Effect.provide(NodeServices.layer),
    ),
  );
