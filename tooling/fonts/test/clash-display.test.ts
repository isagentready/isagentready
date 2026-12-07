/**
 * The download of Clash Display without network access: a stub gives the archive. The archive
 * holds the files of the cache, which `pnpm install` fills.
 */
import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import {
  CLASH_DISPLAY_ARCHIVE_URL,
  CLASH_DISPLAY_DIRECTORY,
  CLASH_DISPLAY_FILES,
  type Download,
  describeError,
  ensureClashDisplay,
  fetchBytes,
  FontDownloadError,
  sha256Hex,
  zipFile,
} from "../clash-display.ts";

const FOLDER = "ClashDisplay_Complete/Fonts/WEB/fonts/";

const cached = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(`${CLASH_DISPLAY_DIRECTORY}${name}`));

const u16 = (value: number): Array<number> => [value & 0xff, (value >>> 8) & 0xff];
const u32 = (value: number): Array<number> => [...u16(value & 0xffff), ...u16(value >>> 16)];

/** A ZIP archive with deflated entries, the same structure as the Fontshare archive. */
const zip = (
  files: ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array }>,
): Uint8Array => {
  const local: Array<number> = [];
  const central: Array<number> = [];
  for (const file of files) {
    const name = [...new TextEncoder().encode(file.name)];
    const data = [...deflateRawSync(file.bytes)];
    const offset = local.length;
    const sizes = [...u32(0), ...u32(data.length), ...u32(file.bytes.length)];
    local.push(...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(8), ...u32(0), ...sizes);
    local.push(...u16(name.length), ...u16(0), ...name, ...data);
    central.push(...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(8), ...u32(0));
    central.push(...sizes, ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0));
    central.push(...u32(0), ...u32(offset), ...name);
  }
  const end = [
    ...u32(0x06054b50),
    ...u16(0),
    ...u16(0),
    ...u16(files.length),
    ...u16(files.length),
    ...u32(central.length),
    ...u32(local.length),
    ...u16(0),
  ];
  return new Uint8Array([...local, ...central, ...end]);
};

const officialArchive = (): Uint8Array =>
  zip(
    CLASH_DISPLAY_FILES.map((file) => ({
      name: file.archivePath,
      bytes: cached(file.name),
    })),
  );

/** A download stub that counts its calls. */
const stub = (
  archive: Uint8Array,
): { readonly download: Download; readonly calls: () => number } => {
  let calls = 0;
  return {
    download: () =>
      Effect.sync(() => {
        calls += 1;
        return archive;
      }),
    calls: () => calls,
  };
};

const tempDirectory = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped({ prefix: "clash-display-" });
});

const hashesIn = (directory: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    return yield* Effect.forEach(CLASH_DISPLAY_FILES, (file) =>
      fs.readFile(path.join(directory, file.name)).pipe(Effect.map(sha256Hex)),
    );
  });

const pinned = CLASH_DISPLAY_FILES.map((file) => file.sha256);

describe("ensureClashDisplay", () => {
  it("has the pinned bytes in the cache after pnpm install", () => {
    expect(CLASH_DISPLAY_FILES.map((file) => sha256Hex(cached(file.name)))).toEqual(pinned);
  });

  it.effect("downloads one time and then uses the cache", () =>
    Effect.gen(function* () {
      const directory = yield* tempDirectory;
      const source = stub(officialArchive());
      expect(yield* ensureClashDisplay({ directory, download: source.download })).toBe(
        "downloaded",
      );
      expect(yield* hashesIn(directory)).toEqual(pinned);
      expect(yield* ensureClashDisplay({ directory, download: source.download })).toBe("cached");
      expect(source.calls()).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("fills one empty cache from two runs at the same time", () =>
    Effect.gen(function* () {
      const directory = yield* tempDirectory;
      const source = stub(officialArchive());
      const results = yield* Effect.all(
        Array.from({ length: 4 }, () =>
          ensureClashDisplay({ directory, download: source.download }),
        ),
        { concurrency: "unbounded" },
      );
      expect(results).toEqual(["downloaded", "downloaded", "downloaded", "downloaded"]);
      expect(yield* hashesIn(directory)).toEqual(pinned);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("replaces a cache file that has other bytes", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* tempDirectory;
      const source = stub(officialArchive());
      yield* ensureClashDisplay({ directory, download: source.download });
      const target = `${directory}/ClashDisplay-Bold.woff2`;
      const changed = cached("ClashDisplay-Bold.woff2");
      changed[100] = (changed[100] ?? 0) ^ 0xff;
      yield* fs.writeFile(target, changed);
      expect(yield* ensureClashDisplay({ directory, download: source.download })).toBe(
        "downloaded",
      );
      expect(yield* hashesIn(directory)).toEqual(pinned);
      expect(source.calls()).toBe(2);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("fails and writes nothing when one file of the archive has other bytes", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* tempDirectory;
      const changed = cached("ClashDisplay-Semibold.woff2");
      changed[changed.length - 1] = (changed[changed.length - 1] ?? 0) ^ 0x01;
      const archive = zip(
        CLASH_DISPLAY_FILES.map((file) => ({
          name: file.archivePath,
          bytes: file.name === "ClashDisplay-Semibold.woff2" ? changed : cached(file.name),
        })),
      );
      const error = yield* Effect.flip(
        ensureClashDisplay({ directory, download: stub(archive).download }),
      );
      expect(error._tag).toBe("@isagentready/fonts/FontHashMismatch");
      expect(describeError(error)).toContain(
        `ClashDisplay-Semibold.woff2 from ${CLASH_DISPLAY_ARCHIVE_URL} has the SHA-256 ${sha256Hex(changed)}`,
      );
      expect(yield* fs.readDirectory(directory)).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("fails when the archive has no file of a weight", () =>
    Effect.gen(function* () {
      const directory = yield* tempDirectory;
      const archive = zip(
        CLASH_DISPLAY_FILES.filter((file) => file.name !== "ClashDisplay-Regular.woff2").map(
          (file) => ({ name: file.archivePath, bytes: cached(file.name) }),
        ),
      );
      const error = yield* Effect.flip(
        ensureClashDisplay({ directory, download: stub(archive).download }),
      );
      expect(describeError(error)).toContain(
        `the archive has no file ${FOLDER}ClashDisplay-Regular.woff2`,
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("fails when the download is not a ZIP archive", () =>
    Effect.gen(function* () {
      const directory = yield* tempDirectory;
      const page = new TextEncoder().encode("<!doctype html><title>Fontshare</title>");
      const error = yield* Effect.flip(
        ensureClashDisplay({ directory, download: stub(page).download }),
      );
      expect(describeError(error)).toContain("the download is not a ZIP archive");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("names the URL and the command when the download fails", () =>
    Effect.gen(function* () {
      const directory = yield* tempDirectory;
      const download: Download = (url) =>
        Effect.fail(new FontDownloadError({ url, message: "getaddrinfo ENOTFOUND" }));
      const error = yield* Effect.flip(ensureClashDisplay({ directory, download }));
      const message = describeError(error);
      expect(message).toContain(
        `the download of ${CLASH_DISPLAY_ARCHIVE_URL} failed: getaddrinfo ENOTFOUND`,
      );
      expect(message).toContain("node tooling/fonts/fetch-fonts.ts");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("fetchBytes", () => {
  it.effect("fails with a FontDownloadError when the server refuses the connection", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(fetchBytes("http://127.0.0.1:9/fonts.zip"));
      expect(error._tag).toBe("@isagentready/fonts/FontDownloadError");
      expect(error.url).toBe("http://127.0.0.1:9/fonts.zip");
    }),
  );
});

describe("zipFile", () => {
  it.effect("reads a deflated entry", () =>
    Effect.gen(function* () {
      const bytes = new TextEncoder().encode("Clash Display ".repeat(100));
      const archive = zip([{ name: "a/b.txt", bytes }]);
      expect(yield* zipFile(archive, "a/b.txt")).toEqual(bytes);
    }),
  );
});
