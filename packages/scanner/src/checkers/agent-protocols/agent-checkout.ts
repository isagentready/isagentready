/**
 * Port of `AgentProtocols.AgentCheckout`: checkpoint 4.27, agent checkout
 * (experimental, commerce surface only).
 *
 * An agent can finish a purchase when the checkout supports an agent payment
 * path. The check looks for three signals:
 *
 * - Stripe Link markers on the home page or the checkout page,
 * - Shared Payment Token markers on those pages,
 * - a `checkout_sessions` endpoint in the ACP manifest (`/.well-known/acp.json`).
 *
 * The probe sends GET requests only: the ACP manifest and one same-origin
 * checkout page. It never sends a POST to a commerce endpoint.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { Checkpoint, CheckpointStatus } from "../../checkpoint.ts";
import { downcaseAscii, trim } from "../../elixir.ts";
import { Fetcher } from "../../fetcher.ts";
import { isJsonArray, isJsonObject, type JsonValue } from "../../json.ts";
import { sameOrigin } from "../../origin.ts";
import { asciiSpace } from "../../regex.ts";
import { indexFrom } from "../../text-scan.ts";
import { mergeUri, parseUri, strictUri, uriToString } from "../../uri.ts";
import { isStatusIn } from "./extended-support.ts";
import { scanAnchorHrefValues } from "./markup-scan.ts";
import type { AgentCheckoutModule, JsonObject, Probe } from "./module.ts";
import { skipCheckpoint } from "./support.ts";
import { limitText } from "../../site-values.ts";
import { pushReversed } from "../../stack.ts";

const id = "4.27";
const name = "Agent checkout";
const maxScore = 5;
const acpPath = "/.well-known/acp.json";
// Runs on a resolved URL path. One alternation and a fixed tail: linear.
const checkoutPath = /\/(?:checkout|cart|basket)(?:[/?#]|$)/i;

// Literal markers. Each runs in linear time.
const stripeLinkLiterals: ReadonlyArray<RegExp> = [
  /link-authentication-element/i,
  /linkAuthenticationElement/,
  /checkout\.link\.com/i,
];
const sharedPaymentTokenMarkers: ReadonlyArray<RegExp> = [
  /shared[_-]?payment[_-]?token/i,
  // One start per `spt_`, and the class run ends the match: linear.
  /\bspt_[A-Za-z0-9]{6,}/,
];

const why =
  "Agents can finish a purchase only when the checkout accepts an agent payment path. Examples are Stripe Link, a Shared Payment Token and an ACP checkout session.";

const references = [
  { title: "Agentic Commerce Protocol", url: "https://www.agenticcommerce.dev" },
  { title: "Stripe agentic commerce", url: "https://docs.stripe.com/agentic-commerce" },
];

const methodTypes = /payment_?method_?types/g;
const linkValue = /["']link["']/y;
const closeBracket = /\]/g;
const typesSeparator = new RegExp(`["':=[]|${asciiSpace}`);

/**
 * `Regex.match?(~r/payment_?method_?types["'\s:=\[]+[^\]]{0,200}["']link["']/i, html)`
 * in linear time.
 *
 * After the name at `end`, the separator run covers `[end, run)` and holds
 * no `]`. A link value at `j` matches when `end < j`, no `]` lies in
 * `[end, j)`, and `j - run <= 200`. The separator runs of two names do not
 * overlap, so the windows overlap by at most 200 characters.
 */
/** The end of the run of separator characters from `start`. */
const separatorRunEnd = (lower: string, start: number): number => {
  let run = start;
  while (run < lower.length && typesSeparator.test(lower[run] ?? "")) {
    run += 1;
  }
  return run;
};

/** A quoted `link` value at a position in `[from, last]`. */
const hasLinkValue = (lower: string, from: number, last: number): boolean => {
  for (let index = from; index <= last; index += 1) {
    linkValue.lastIndex = index;
    if (linkValue.test(lower)) {
      return true;
    }
  }
  return false;
};

const hasPaymentMethodTypesLink = (html: string): boolean => {
  const lower = downcaseAscii(html);
  // The ends grow, so the next `]` is searched again only when it lies behind.
  let bracket = -2;
  methodTypes.lastIndex = 0;
  for (let found = methodTypes.exec(lower); found !== null; found = methodTypes.exec(lower)) {
    const end = found.index + found[0].length;
    const run = separatorRunEnd(lower, end);
    if (bracket !== -1 && bracket < end) {
      bracket = indexFrom(closeBracket, lower, end);
    }
    const last = Math.min(bracket === -1 ? lower.length : bracket, run + 200);
    if (run > end && hasLinkValue(lower, end + 1, last)) {
      return true;
    }
    methodTypes.lastIndex = Math.max(methodTypes.lastIndex, run);
  }
  return false;
};

const hasStripeLink = (html: string): boolean =>
  Arr.some(stripeLinkLiterals, (marker) => marker.test(html)) || hasPaymentMethodTypesLink(html);

const hasSharedPaymentToken = (html: string): boolean =>
  Arr.some(sharedPaymentTokenMarkers, (marker) => marker.test(html));

/**
 * `checkout_sessions?/1`: a `checkout_sessions` key or string anywhere in the
 * manifest. A loop, not recursion, because a decoded document can nest deeply.
 */
const hasCheckoutSessions = (manifest: JsonObject | null): boolean => {
  const pending: Array<JsonValue> = manifest === null ? [] : [manifest];
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (typeof value === "string" && Str.includes(value, "checkout_sessions")) {
      return true;
    }
    if (isJsonArray(value)) {
      pushReversed(pending, value);
    } else if (isJsonObject(value)) {
      if (Rec.has<string, JsonValue>(value, "checkout_sessions")) {
        return true;
      }
      pushReversed(pending, Rec.values(value));
    }
  }
  return false;
};

/**
 * `checkout_url/2`: the first same-origin link of the home page to a
 * checkout, cart or basket path. Where Elixir raises, it gives `null`.
 */
const checkoutUrl = (baseUrl: string, html: string): string | null => {
  for (const href of scanAnchorHrefValues(html)) {
    const base = strictUri(baseUrl);
    const target = strictUri(trim(href));
    if (base === undefined || target === undefined) {
      continue;
    }
    const merged = mergeUri(base, target);
    const url = merged === undefined ? undefined : uriToString(merged);
    if (url === undefined) {
      return null;
    }
    if (sameOrigin(baseUrl, url) && checkoutPath.test(parseUri(url).path ?? "")) {
      return url;
    }
  }
  return null;
};

/** The evidence of `probe/4`. */
interface CheckoutProbe {
  readonly homeHtml: string;
  readonly acp: JsonObject | null;
  readonly checkoutUrl: string | null;
  readonly checkoutHtml: string | null;
}

const fetchAcp = (baseUrl: string): Probe<JsonObject | null> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    if (!fetcher.supports("fetchJson")) {
      return null;
    }
    const result = yield* Effect.result(fetcher.fetchJson(`${baseUrl}${acpPath}`));
    return Result.isSuccess(result) && isJsonObject(result.success) ? result.success : null;
  });

const fetchCheckout = (url: string | null): Probe<string | null> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    if (url === null || !fetcher.supports("fetchPageSameOrigin")) {
      return null;
    }
    const result = yield* Effect.result(fetcher.fetchPageSameOrigin(url));
    return Result.isSuccess(result) && isStatusIn(result.success.status, 200, 299)
      ? result.success.body
      : null;
  });

interface Observed {
  readonly signals: ReadonlyArray<string>;
  readonly checkout_url: string | null;
  readonly checkout_page_fetched: boolean;
  readonly acp_manifest: boolean;
}

const build = (
  status: CheckpointStatus,
  score: number,
  reasonCode: string | null,
  observed: Observed,
): Checkpoint => ({
  id,
  name,
  status,
  score,
  max_score: maxScore,
  reason_code: reasonCode,
  observed: { ...observed, signals: [...observed.signals] },
  evidence: {
    verification_scope: "markup_and_manifest_only",
    purchase_executed: false,
    task_success: "unknown",
  },
  details:
    status === "pass"
      ? "Agent checkout signals found: %{signals}."
      : "No Stripe Link, Shared Payment Token or ACP checkout_sessions signal was found.",
  details_bindings: {
    signals: Arr.join(observed.signals, ", "),
    checkout_url: observed.checkout_url ?? "none",
  },
  recommendation:
    status === "pass"
      ? null
      : "Give agents a payment path: accept Stripe Link or Shared Payment Tokens at checkout, or declare a checkout_sessions endpoint in /.well-known/acp.json.",
  why,
  code_example:
    status === "pass"
      ? null
      : '{"flows": ["checkout"], "capabilities": {"checkout": {"endpoint": "https://example.com/acp/checkout_sessions"}}}',
  references,
});

/** `checkpoint(:not_commerce)`. */
export const notCommerceCheckpoint = (): Checkpoint => ({
  ...skipCheckpoint(id, name, 0),
  details: "Skipped because the site shows no commerce surface.",
  details_bindings: { skip_reason: "commerce_surface_not_detected" },
  evidence: { skip_reason: "commerce_surface_not_detected" },
});

/** `checkpoint/1` of a commerce probe. */
const checkpointOf = (probe: CheckoutProbe): Checkpoint => {
  const pages =
    probe.checkoutHtml === null ? [probe.homeHtml] : [probe.homeHtml, probe.checkoutHtml];
  const signals = [
    ...(Arr.some(pages, hasStripeLink) ? ["stripe_link"] : []),
    ...(Arr.some(pages, hasSharedPaymentToken) ? ["shared_payment_token"] : []),
    ...(hasCheckoutSessions(probe.acp) ? ["acp_checkout_sessions"] : []),
  ];
  const observed: Observed = {
    signals,
    // A link of the site: bounded.
    checkout_url: probe.checkoutUrl === null ? null : limitText(probe.checkoutUrl, "url"),
    checkout_page_fetched: probe.checkoutHtml !== null,
    acp_manifest: probe.acp !== null,
  };
  return signals.length === 0
    ? build("fail", 0, "agent_checkout_markers_missing", observed)
    : build("pass", maxScore, null, observed);
};

/** `AgentCheckout.probe/4` and `checkpoint/1`. */
export const probeAgentCheckout = (
  baseUrl: string,
  html: string,
  commerce: boolean,
): Probe<() => Checkpoint> =>
  commerce
    ? Effect.gen(function* () {
        const url = checkoutUrl(baseUrl, html);
        const acp = yield* fetchAcp(baseUrl);
        const checkoutHtml = yield* fetchCheckout(url);
        const probe: CheckoutProbe = { homeHtml: html, acp, checkoutUrl: url, checkoutHtml };
        return () => checkpointOf(probe);
      })
    : Effect.succeed(notCommerceCheckpoint);

/** The 4.27 module of the composition. */
export const agentCheckout: AgentCheckoutModule = {
  probe: probeAgentCheckout,
  notCommerce: notCommerceCheckpoint,
};
