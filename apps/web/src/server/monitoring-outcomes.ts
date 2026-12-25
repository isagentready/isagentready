/**
 * The outcome import posts of the monitoring settings. Port of the
 * `import_search_console` and `import_crawler_log` events of `MonitoringLive`
 * with the uploads of `allow_outcome_uploads/1`.
 *
 * A form posts `multipart/form-data` to
 * `/:locale/monitoring/:site_id/outcome-imports/{search-console,crawler-log}`.
 * The router bounds every body at 1 MiB, so the pipeline sends these paths
 * here first (`shell/pipeline.ts`). The handler:
 *
 * 1. refuses a post from another site (`403`), and a post without a session
 *    or without access (the locked answer) before it parses the upload. It
 *    reads the upload to the bound and drops it, so the client gets the answer;
 * 2. refuses a declared body above the bound of the import without a read,
 *    and stops the read at the bound;
 * 3. checks the files as Phoenix did (one `.csv` file per field, the size
 *    limit of each file);
 * 4. sends the import to the API Worker as one raw body: the IARSC1 envelope
 *    of the two Search Console exports, or the bytes of the crawler log;
 * 5. answers `303` to the panel with the message in the notice cookie.
 *
 * Server code only.
 */
import { ActionAnswer, type OutcomeImportKind } from "@isagentready/monitoring-page/model";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ApiFetcher } from "./internal-api.ts";
import { noticeCookie, safeRedirect, sessionCookie, sessionToken } from "./monitoring.ts";
import { seeOther } from "./monitoring-routes.ts";
import { isSameSitePost } from "./site-audit-cookies.ts";
import type { Locale } from "../pages/monitoring/paths.ts";

const MIB = 1024 * 1024;

/** `CsvLimits.search_console_max_bytes/0` and `crawler_log_max_bytes/0`. */
const outcomeFileLimits: Readonly<Record<OutcomeImportKind, number>> = {
  search_console: 2 * MIB,
  crawler_log: 25 * MIB,
};

/** The file fields of each kind, as the uploads of `MonitoringLive`. */
const outcomeFileFields: Readonly<Record<OutcomeImportKind, ReadonlyArray<string>>> = {
  search_console: ["search_console_dates", "search_console_filters"],
  crawler_log: ["crawler_log"],
};

/** The room of the multipart framing around the files. */
const FRAMING_BYTES = 64 * 1024;

/** The largest body of a post: the files of the kind and their framing. */
export const outcomeBodyLimit = (kind: OutcomeImportKind): number =>
  outcomeFileFields[kind].length * outcomeFileLimits[kind] + FRAMING_BYTES;

const pathPattern =
  /^\/(en|nl)\/monitoring\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/outcome-imports\/(search-console|crawler-log)$/;

/** The target of an import post. */
export interface OutcomeImportTarget {
  readonly locale: Locale;
  readonly siteId: string;
  readonly kind: OutcomeImportKind;
}

/** The target of a path, or `null` for another path. */
export const outcomeImportTarget = (pathname: string): OutcomeImportTarget | null => {
  const match = pathPattern.exec(pathname);
  const [, locale, siteId, kind] = match ?? [];
  if ((locale !== "en" && locale !== "nl") || siteId === undefined) {
    return null;
  }
  return { locale, siteId, kind: kind === "crawler-log" ? "crawler_log" : "search_console" };
};

/** The panel of the settings, where the message shows. */
const panelPath = (target: OutcomeImportTarget): string =>
  `/${target.locale}/monitoring/${target.siteId}?tab=settings#outcome-imports`;

const toPanel = (target: OutcomeImportTarget, key: string): Response =>
  seeOther(panelPath(target), [noticeCookie({ kind: "alert", key })]);

/** A stream that fails after `limit` bytes, so a read never holds more. */
const capped = (body: ReadableStream<Uint8Array>, limit: number): ReadableStream<Uint8Array> => {
  let size = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform: (chunk, controller) => {
        size += chunk.length;
        if (size > limit) {
          controller.error(new RangeError("body too large"));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
};

/** The longest time that an early answer waits for the rest of its upload. */
export const discardDeadlineMs = 10_000;

/**
 * Reads the rest of an upload to the bound and drops it. workerd closes the
 * connection when the answer leaves before the body is read. A client that
 * still sends the body then loses the answer. A body that declares more than
 * the bound stays unread: its client gets the close. At the bound or at the
 * deadline, the read stops and cancels the rest of the body.
 *
 * The answer does not wait for the abort to settle: in workerd, the abort of
 * a pipe from a stalled client body settles only when the client sends again.
 */
const discardUpload = async (request: Request, limit: number): Promise<void> => {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (request.body === null || request.bodyUsed || !(declared <= limit)) {
    return;
  }
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      stop.abort();
      resolve();
    }, discardDeadlineMs);
  });
  const drained = capped(request.body, limit)
    .pipeTo(new WritableStream(), { signal: stop.signal })
    .catch((): undefined => undefined);
  await Promise.race([drained, deadline]);
  clearTimeout(timer);
};

/** Answers before the upload is used, after the client sent all of it. */
const earlyAnswer = async (
  request: Request,
  target: OutcomeImportTarget,
  response: Response,
): Promise<Response> => {
  await discardUpload(request, outcomeBodyLimit(target.kind));
  return response;
};

type FormRead =
  | { readonly kind: "form"; readonly form: FormData }
  | { readonly kind: "too_large" }
  | { readonly kind: "invalid" };

/** The multipart form of a request, read up to `limit` bytes. */
const readMultipart = async (request: Request, limit: number): Promise<FormRead> => {
  const type = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;/i.test(type) || request.body === null) {
    return { kind: "invalid" };
  }
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > limit) {
    return { kind: "too_large" };
  }
  let overflow = false;
  const body = capped(request.body, limit);
  const form = await new Response(body, { headers: { "content-type": type } })
    .formData()
    .catch((error: unknown): null => {
      overflow = error instanceof RangeError;
      return null;
    });
  if (form === null) {
    return overflow ? { kind: "too_large" } : { kind: "invalid" };
  }
  return { kind: "form", form };
};

type FileCheck =
  | { readonly kind: "files"; readonly files: ReadonlyArray<File> }
  | { readonly kind: "error"; readonly key: string };

/**
 * The files of the kind. Port of `outcome_files_ready/2` and of the upload
 * errors of `OutcomeComponents.panel/1`: each field holds one `.csv` file
 * that is not empty and not above the limit.
 */
const filesOf = (form: FormData, kind: OutcomeImportKind): FileCheck => {
  const files: Array<File> = [];
  for (const name of outcomeFileFields[kind]) {
    const entries = form.getAll(name).filter((entry): entry is File => typeof entry !== "string");
    const chosen = entries.filter((file) => file.name !== "" || file.size > 0);
    if (chosen.length > 1) {
      return { kind: "error", key: "outcome_upload_too_many_files" };
    }
    const file = chosen[0];
    if (file === undefined) {
      return {
        kind: "error",
        key: kind === "crawler_log" ? "outcome_error_missing_file" : "outcome_error_missing_files",
      };
    }
    if (!file.name.toLowerCase().endsWith(".csv")) {
      return { kind: "error", key: "outcome_upload_not_accepted" };
    }
    // An empty export cannot hold a header: Phoenix answered `empty_file`.
    if (file.size === 0) {
      return { kind: "error", key: "outcome_error_invalid_file" };
    }
    if (file.size > outcomeFileLimits[kind]) {
      return { kind: "error", key: "outcome_upload_too_large" };
    }
    files.push(file);
  }
  return { kind: "files", files };
};

const encoder = new TextEncoder();

/** The raw body of the import: the IARSC1 envelope (`SearchConsoleEnvelope.pack/2`), or the log. */
const importBody = (kind: OutcomeImportKind, files: ReadonlyArray<File>): Blob => {
  if (kind === "crawler_log") {
    return files[0] ?? new Blob([]);
  }
  const [dates, filters] = files;
  const datesSize = dates?.size ?? 0;
  return new Blob([
    encoder.encode(`IARSC1\n${datesSize}\n`),
    dates ?? new Blob([]),
    filters ?? new Blob([]),
  ]);
};

const decodeAnswer = (value: unknown): ActionAnswer | null =>
  Effect.runSync(
    Schema.decodeUnknownEffect(ActionAnswer)(value).pipe(
      Effect.orElseSucceed((): ActionAnswer | null => null),
    ),
  );

/** The request of one call of the import endpoint. Without a body, it is the access check. */
const importRequest = (
  request: Request,
  target: OutcomeImportTarget,
  body: Blob | null,
): Request => {
  const query = new URLSearchParams({
    siteId: target.siteId,
    kind: target.kind,
    locale: target.locale,
    ...(body === null ? { check: "1" } : {}),
  });
  const ip = request.headers.get("cf-connecting-ip");
  return new Request(`https://api.internal/internal/web/monitoring/outcome-import?${query}`, {
    method: "POST",
    headers: {
      "content-type": target.kind === "crawler_log" ? "text/csv" : "application/octet-stream",
      "x-monitoring-session-token": sessionToken(request),
      // The importer needs the exact size before the bytes (`combined_hash/1`).
      "content-length": String(body?.size ?? 0),
      ...(ip === null ? {} : { "cf-connecting-ip": ip }),
    },
    body,
  });
};

/**
 * One call of the import endpoint. `rate_limited` for the limit of the
 * posts, `null` for a failure.
 */
const callImport = async (
  api: ApiFetcher,
  request: Request,
  target: OutcomeImportTarget,
  body: Blob | null,
): Promise<ActionAnswer | "rate_limited" | null> => {
  const response = await api.fetch(importRequest(request, target, body)).catch((): null => null);
  if (response === null || response.status !== 200) {
    return response?.status === 429 ? "rate_limited" : null;
  }
  return decodeAnswer(await response.json().catch((): unknown => null));
};

/** The response of an answer of the API Worker. */
const answered = (
  target: OutcomeImportTarget,
  answer: ActionAnswer | "rate_limited" | null,
): Response | null => {
  if (answer === null || answer === "rate_limited") {
    return toPanel(target, answer === null ? "outcome_error_failed" : "outcome_error_rate_limited");
  }
  return answer.redirect === null
    ? null
    : seeOther(safeRedirect(answer.redirect, target.locale), [
        ...(answer.session._tag === "Set" ? [sessionCookie(answer.session.token)] : []),
        ...(answer.notice === null ? [] : [noticeCookie(answer.notice)]),
      ]);
};

/** The locked answer of a post without a session, as `lock_dashboard/1`. */
const locked = (target: OutcomeImportTarget): Response =>
  seeOther(`/${target.locale}/monitoring/${target.siteId}`, [
    noticeCookie({ kind: "alert", key: "access_not_verified" }),
  ]);

/** Runs one import post of the settings page. */
export const outcomeImportPost = async (
  api: ApiFetcher,
  request: Request,
  target: OutcomeImportTarget,
): Promise<Response> => {
  if (!isSameSitePost(request)) {
    return earlyAnswer(
      request,
      target,
      new Response("Forbidden", {
        status: 403,
        headers: { "content-type": "text/plain; charset=utf-8" },
      }),
    );
  }
  // No byte of the upload is parsed or sent on before the API Worker accepts the session.
  if (sessionToken(request) === "") {
    return earlyAnswer(request, target, locked(target));
  }
  const refused = answered(target, await callImport(api, request, target, null));
  if (refused !== null) {
    return earlyAnswer(request, target, refused);
  }
  const read = await readMultipart(request, outcomeBodyLimit(target.kind));
  if (read.kind !== "form") {
    return earlyAnswer(
      request,
      target,
      toPanel(
        target,
        read.kind === "too_large" ? "outcome_error_file_too_large" : "outcome_error_failed",
      ),
    );
  }
  const checked = filesOf(read.form, target.kind);
  if (checked.kind === "error") {
    return toPanel(target, checked.key);
  }
  const body = importBody(target.kind, checked.files);
  return (
    answered(target, await callImport(api, request, target, body)) ??
    toPanel(target, "outcome_error_failed")
  );
};
