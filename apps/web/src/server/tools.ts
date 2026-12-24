/**
 * The server side of the free tool pages: the form of a visitor in, a tool
 * view out. Server code only: it decodes the replies of the API Worker with
 * the schemas of `@isagentready/tools/wire`, so the browser bundle must not
 * import it. A page reaches it through its POST handler or a server function.
 *
 * Bounds of one request:
 * - The form body is read up to `maxFormBytes`. A larger body is refused
 *   before the API is called.
 * - A POST from another origin is refused, so a page of another site cannot
 *   spend the quota of a visitor.
 * - The API Worker applies the quota, the burst limit and the deadline.
 */
import { LlmsReply, RobotsReply, StructuredDataReply } from "@isagentready/tools/wire";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { render } from "@isagentready/tools/llms-txt-generator";
import type { LlmsFields, ToolAction, ToolKind, ToolView } from "../pages/tools/view.ts";
import { displayText } from "../pages/tools/display.ts";
import { boundedBody } from "../shell/bounded-body.ts";
import type { ApiFetcher } from "./internal-api.ts";
import { siteForHost } from "../shell/site.ts";
import { emptyFields, fieldNames, llmsFieldLimits } from "../pages/tools/view.ts";

/** The largest form body that a tool page reads: the 256 KiB paste limit, encoded, with room. */
const maxFormBytes = 1024 * 1024;

/** The cookie of the browser session. The API Worker counts the session bucket of the tools on it. */
export const TOOL_SESSION_COOKIE = "iar_session";

/** The header that carries the session to the API Worker. */
const sessionHeader = "x-tool-session-token";

const internalOrigin = "https://api.internal";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The session id of a cookie header, or `null`. Only a UUID counts. */
export const sessionFromCookie = (cookie: string | null): string | null => {
  for (const part of (cookie ?? "").split(";")) {
    const [name, value] = part.trim().split("=");
    if (name === TOOL_SESSION_COOKIE && value !== undefined && uuidPattern.test(value)) {
      return value;
    }
  }
  return null;
};

/** The `Set-Cookie` value of a new session. It lives as long as the browser session, as in Phoenix. */
export const sessionCookieHeader = (id: string, secure: boolean): string =>
  `${TOOL_SESSION_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;

/** The visitor of a request: the address that Cloudflare saw and the browser session. */
type Visitor = { readonly ip: string; readonly sessionId: string | null };

export const visitorOf = (request: Request): Visitor => ({
  ip: request.headers.get("cf-connecting-ip") ?? "unknown",
  sessionId: sessionFromCookie(request.headers.get("cookie")),
});

/**
 * Whether the host of a request serves the tools. The tools exist on
 * IsAgentReady only; the loader of a tool page sends a WebMCP Audit visitor
 * there, so a post on that host runs no tool.
 */
export const servesTools = (request: Request): boolean =>
  siteForHost(new URL(request.url).hostname).key === "isagentready";

/** A POST with an `Origin` header of another host is refused. A form of this site sends its own. */
export const sameOrigin = (request: Request): boolean => {
  const origin = request.headers.get("origin");
  if (origin === null || origin === "null") {
    return origin === null;
  }
  return URL.canParse(origin) && new URL(origin).host === new URL(request.url).host;
};

/** Reads an URL-encoded form body up to `maxBytes`. A larger body, or another type, gives `null`. */
export const readToolForm = async (
  request: Request,
  maxBytes: number = maxFormBytes,
): Promise<URLSearchParams | null> => {
  const type = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("application/x-www-form-urlencoded")) {
    return null;
  }
  const bytes = await boundedBody(request, maxBytes);
  if (bytes === null) {
    return null;
  }
  return new URLSearchParams(new TextDecoder().decode(bytes));
};

const post = async (
  api: ApiFetcher,
  path: string,
  body: unknown,
  visitor: Visitor,
): Promise<unknown> => {
  const headers: Record<string, string> = {
    accept: "application/json",
    "content-type": "application/json",
    "cf-connecting-ip": visitor.ip,
  };
  if (visitor.sessionId !== null) {
    headers[sessionHeader] = visitor.sessionId;
  }
  const response = await api
    .fetch(
      new Request(`${internalOrigin}/internal/tools/${path}`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      }),
    )
    .catch(() => null);
  return response === null ? undefined : response.json().catch((): unknown => undefined);
};

const failedRequest = { _tag: "RequestFailed" } as const;

/** Decodes a reply of the API. Anything else is a failed request. */
const decode =
  <A, I>(schema: Schema.Codec<A, I>) =>
  (body: unknown): A | typeof failedRequest => {
    const exit = Schema.decodeUnknownExit(schema)(body);
    return exit._tag === "Success" ? exit.value : failedRequest;
  };

const text = (form: URLSearchParams, name: string): string => form.get(name) ?? "";

const optional = (form: URLSearchParams, name: string): string | null => form.get(name);

/** The fields of the llms.txt form, bounded to the field limits of the generator. */
const llmsFieldsOf = (form: URLSearchParams): LlmsFields => {
  const fields: Record<string, string> = { ...emptyFields };
  for (const name of fieldNames) {
    fields[name] = text(form, `llms[${name}]`);
  }
  return {
    name: fields.name ?? "",
    summary: fields.summary ?? "",
    details: fields.details ?? "",
    sections: fields.sections ?? "",
  };
};

/** The llms.txt text of the fields, or `null` without a site name. Pure, no quota. */
export const renderLlms = (fields: LlmsFields): string | null =>
  Effect.runSync(render(fields).pipe(Effect.orElseSucceed(() => null)));

/** The fields of a draft with each unsafe character replaced, each at most its limit. */
const safeFields = (fields: LlmsFields): LlmsFields => ({
  name: displayText(fields.name, llmsFieldLimits.name),
  summary: displayText(fields.summary, llmsFieldLimits.summary),
  details: displayText(fields.details, llmsFieldLimits.details),
  sections: displayText(fields.sections, llmsFieldLimits.sections),
});

/** The action of a posted form. Each form has a hidden `_action` field. */
const formAction = (form: URLSearchParams): ToolAction => {
  const action = form.get("_action");
  return action === "paste" || action === "update" ? action : "fetch";
};

/**
 * Runs the posted form of a tool page. `pagesLabel` is the heading of the
 * page links of an llms.txt draft, in the locale of the page.
 */
export const runToolForm = async (
  api: ApiFetcher,
  kind: ToolKind,
  form: URLSearchParams,
  visitor: Visitor,
  pagesLabel: string,
): Promise<ToolView> => {
  const action = formAction(form);
  switch (kind) {
    case "robots": {
      const input = {
        action,
        url: text(form, "fetch[url]"),
        path: text(form, action === "paste" ? "paste[path]" : "fetch[path]"),
        body: text(form, "paste[body]"),
      };
      const reply =
        action === "paste"
          ? await post(
              api,
              "robots-txt-tester/paste",
              { body: input.body, path: optional(form, "paste[path]") },
              visitor,
            )
          : await post(
              api,
              "robots-txt-tester/fetch",
              { url: input.url, path: optional(form, "fetch[path]") },
              visitor,
            );
      return { kind, input, reply: decode(RobotsReply)(reply) };
    }
    case "llms": {
      const fields = llmsFieldsOf(form);
      if (action === "update") {
        return {
          kind,
          input: { url: text(form, "fetch[url]"), fields },
          reply: null,
          output: renderLlms(fields),
        };
      }
      const url = text(form, "fetch[url]");
      const reply = decode(LlmsReply)(
        await post(api, "llms-txt-generator/draft", { url, pagesLabel }, visitor),
      );
      // The draft holds text of the site: its control and direction characters become U+FFFD.
      const drafted = reply._tag === "Completed" ? safeFields(reply.result.fields) : fields;
      return { kind, input: { url, fields: drafted }, reply, output: renderLlms(drafted) };
    }
    case "structured-data": {
      const input = { action, url: text(form, "fetch[url]"), body: text(form, "paste[body]") };
      const reply =
        action === "paste"
          ? await post(api, "structured-data-validator/paste", { body: input.body }, visitor)
          : await post(api, "structured-data-validator/fetch", { url: input.url }, visitor);
      return { kind, input, reply: decode(StructuredDataReply)(reply) };
    }
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
};
