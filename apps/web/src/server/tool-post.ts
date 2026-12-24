/**
 * The serving of a posted tool form, with the bindings of the Worker. The
 * POST handler of a page (without JavaScript) and the server function of a
 * page (with JavaScript) both call `serveTool`. The POST handler gives the
 * view to the page render through the server context, so the page answers
 * with the complete result.
 */
import { isLocale, m, type Locale } from "@isagentready/i18n";
import { setResponseHeader } from "@tanstack/react-start/server";
import { requestFailedView } from "../pages/tools/view.ts";
import { workerEnv } from "./env.ts";
import { internalApi } from "./internal-api.ts";
import type { ToolKind, ToolView } from "../pages/tools/view.ts";
import {
  readToolForm,
  runToolForm,
  sameOrigin,
  servesTools,
  sessionCookieHeader,
  visitorOf,
} from "./tools.ts";

/**
 * Serves one posted tool form: the origin check, the session cookie and the
 * run. The POST handler of a page and the server function of the page both
 * call it, so the page gives the same result with and without JavaScript.
 */
export const serveTool = async (
  request: Request,
  kind: ToolKind,
  form: URLSearchParams | null,
  locale: Locale,
): Promise<ToolView> => {
  if (form === null || !sameOrigin(request) || !servesTools(request)) {
    return requestFailedView(kind);
  }
  const visitor = visitorOf(request);
  const sessionId = visitor.sessionId ?? crypto.randomUUID();
  if (visitor.sessionId === null) {
    setResponseHeader(
      "set-cookie",
      sessionCookieHeader(sessionId, new URL(request.url).protocol === "https:"),
    );
  }
  return runToolForm(
    internalApi(workerEnv()),
    kind,
    form,
    // A new session counts from the first request, as the Phoenix session did.
    { ip: visitor.ip, sessionId },
    m.default_pages_f34a9f21({}, { locale }),
  );
};

const localeOf = (params: unknown): "en" | "nl" => {
  const locale =
    typeof params === "object" && params !== null && "locale" in params ? params.locale : "en";
  return isLocale(locale) ? locale : "en";
};

/** Runs the posted form of the page of `kind`. The POST handler gives the view to `next`. */
export const postedTool = async (
  request: Request,
  kind: ToolKind,
  params: unknown,
): Promise<ToolView> => serveTool(request, kind, await readToolForm(request), localeOf(params));
