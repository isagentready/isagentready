/**
 * The access gate of a page report. It has the rule of a site report
 * (`../access-gate.ts`): a report whose gate failed shows only the access
 * evidence. The texts are about the page. A page that does not exist has its
 * own blocker and its own remedy.
 */
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import {
  failureBindings,
  type GateMessage,
  type GateReason,
  gateReasonOf,
  gateStatus,
  pageFailureCause,
  pageFailureMessages as siteFailureMessages,
  type RobotsGroups,
  robotsGroups,
} from "../access-gate.ts";
import { validDnsHost } from "../dns-host.ts";
import { type Context, messageV4, safeReason } from "../parts-v4.ts";
import { boundedText, lineText } from "../site-text.ts";
import type { StoredCheckpoint } from "../stored-scan.ts";
import type { PageCheckpoint, PageReport } from "./page-report.ts";

type FailedGate = NonNullable<PageReport["access_gate"]>;
type Remedy = FailedGate["remedy"]["id"];
type Blocker = "challenge" | "blocked" | "not_found" | "status" | "unreachable";

/** The blocker message of each kind of failed gate. */
export const pageBlockerMessages = {
  challenge: {
    id: "scanner_this_page_answered_the_scanner_with_43f7d892",
    msgid:
      "This page answered the scanner with a bot challenge. The scanner could not read the page, so the page has no result.",
  },
  blocked: {
    id: "scanner_this_page_answered_the_scanner_with_229ccaa8",
    msgid:
      "This page answered the scanner with HTTP %{status}. The site blocks automated access to the page, so the page has no result.",
  },
  not_found: {
    id: "scanner_this_page_returned_http_status_check_0bbfbe8c",
    msgid: "This page returned HTTP %{status}. Check the URL.",
  },
  status: {
    id: "scanner_this_page_answered_the_scanner_with_3eadab9c",
    msgid:
      "This page answered the scanner with HTTP %{status}. The scanner could not read the page, so the page has no result.",
  },
  unreachable: {
    id: "scanner_the_scanner_did_not_receive_this_bfde49fc",
    msgid: "The scanner did not receive this page, so the page has no result.",
  },
} as const satisfies Readonly<Record<Blocker, GateMessage>>;

/** The message of each remedy. */
export const pageRemedyMessages = {
  allow_verified_agents: {
    id: "scanner_let_verified_agents_fetch_this_page_618a37ab",
    msgid:
      "Let verified agents fetch this page without a CAPTCHA or JavaScript challenge. Keep your rate limits. Then scan the page again.",
  },
  allow_ai_user_agents: {
    id: "scanner_allow_known_ai_user_agents_in_5548a47c",
    msgid:
      "Allow known AI user agents in your WAF or CDN rules, so that this page answers with HTTP 200. Then scan the page again.",
  },
  check_url: {
    id: "scanner_correct_the_path_of_the_url_7c1a07bb",
    msgid:
      "Correct the path of the URL. If the page must exist, make it answer bot requests with HTTP 200. Then scan the page again.",
  },
  serve_page: {
    id: "scanner_make_this_page_answer_bot_requests_b961cd63",
    msgid: "Make this page answer bot requests with HTTP 200. Then scan the page again.",
  },
} as const satisfies Readonly<Record<Remedy, GateMessage>>;

interface PageFailureMessages {
  readonly blocker: GateMessage;
  readonly remedy: GateMessage;
}

/**
 * The texts for a page that the scanner did not receive, by the cause in
 * `observed.page_failure`. Three causes have a blocker that does not name the
 * page, so they use the blocker of a site report.
 */
export const pageFailureMessages: ReadonlyMap<string, PageFailureMessages> = new Map([
  [
    "body_too_large",
    {
      blocker: {
        id: "scanner_a_response_for_this_page_the_d2384126",
        msgid:
          "A response for this page (the page or a redirect) is larger than the scanner limit of %{limit} bytes, so the scanner did not read it.",
      },
      remedy: {
        id: "scanner_make_each_response_for_this_page_970ffe1b",
        msgid:
          "Make each response for this page, redirects included, smaller than %{limit} bytes. Move large inline data, styles and scripts to separate files. Then scan the page again.",
      },
    },
  ],
  [
    "redirect_downgrade",
    {
      blocker: {
        id: "scanner_this_page_redirects_from_https_to_7be4dabb",
        msgid:
          "This page redirects from HTTPS to HTTP. The scanner does not follow a redirect to an insecure URL.",
      },
      remedy: {
        id: "scanner_redirect_https_requests_to_an_https_4ff82102",
        msgid: "Redirect HTTPS requests to an HTTPS URL. Then scan the page again.",
      },
    },
  ],
  [
    "redirect_limit",
    {
      blocker: {
        id: "scanner_this_page_redirects_in_a_loop_99787d51",
        msgid:
          "This page redirects in a loop or too many times, so the scanner did not reach a page.",
      },
      remedy: {
        id: "scanner_make_this_page_answer_after_at_66e51111",
        msgid:
          "Make this page answer after at most a few redirects, without a loop. Then scan the page again.",
      },
    },
  ],
  [
    "tls_error",
    {
      blocker: siteFailureMessages.tls_error.blocker,
      remedy: {
        id: "scanner_check_the_tls_certificate_valid_not_140770a3",
        msgid:
          "Check the TLS certificate (valid, not expired, complete chain) and the TLS configuration of the server. Then scan the page again.",
      },
    },
  ],
  [
    "connection_closed",
    {
      blocker: siteFailureMessages.connection_closed.blocker,
      remedy: {
        id: "scanner_check_that_the_server_sends_the_ae2d93db",
        msgid:
          "Check that the server sends the complete page, and that the server, CDN or firewall does not close connections from automated clients. Then scan the page again.",
      },
    },
  ],
  [
    "unreadable_response",
    {
      blocker: siteFailureMessages.unreadable_response.blocker,
      remedy: {
        id: "scanner_send_a_valid_content_length_the_4fe89e54",
        msgid:
          "Send a valid Content-Length. The scanner asks for a body without compression (Accept-Encoding: identity), so send the body without a content encoding. Then scan the page again.",
      },
    },
  ],
  [
    "interstitial",
    {
      blocker: {
        id: "scanner_this_page_redirects_to_a_page_33fbf747",
        msgid:
          "This page redirects to a page on %{host} that comes before it, such as a consent or login page. The scanner read that page and not this page.",
      },
      remedy: {
        id: "scanner_serve_this_page_at_its_own_168fe4bd",
        msgid:
          "Serve this page at its own address without a redirect to %{host}. If the other page asks for a login, make this page public. If it asks for consent, show that step on this page itself. Then scan the page again.",
      },
    },
  ],
  [
    "interstitial_without_host",
    {
      blocker: {
        id: "scanner_this_page_redirects_to_a_page_a213e44c",
        msgid: "This page redirects to a page that comes before it.",
      },
      remedy: {
        id: "scanner_serve_this_page_at_its_own_2147949a",
        msgid:
          "Serve this page at its own address without a redirect to another site. Then scan the page again.",
      },
    },
  ],
]);

/**
 * A text of robots.txt without control and bidi characters, inside the limit
 * of the contract. The limit counts UTF-16 units, and a code point has at
 * most 2 of them.
 */
const robotsText = (value: string, limit: number): string => {
  const visible = lineText(value);
  return visible.length <= limit ? visible : boundedText(visible, Math.floor(limit / 2) - 1);
};

/** The robots.txt groups with safe texts. */
const pageRobotsGroups = (checkpoint: StoredCheckpoint | undefined): RobotsGroups => {
  const { groups, truncated } = robotsGroups(checkpoint);
  return {
    truncated,
    groups: Arr.map(groups, (group) => ({
      ...group,
      user_agent: group.user_agent === null ? null : robotsText(group.user_agent, 128),
      agents: Arr.map(group.agents, (agent) => robotsText(agent, 128)),
      directives: Arr.map(group.directives, ({ directive, path }) => ({
        directive,
        path: robotsText(path, 256),
      })),
    })),
  };
};

/** The statuses of a page that does not exist. */
const missingStatuses: ReadonlyArray<number> = [404, 410];

const blockerOf = (reason: GateReason, status: number | null): Blocker => {
  if (reason === "access_challenge") {
    return "challenge";
  }
  if (status === null || status === 0) {
    return "unreachable";
  }
  if (reason === "access_blocked") {
    return "blocked";
  }
  return Arr.contains(missingStatuses, status) ? "not_found" : "status";
};

const remedies: Readonly<Record<Blocker, Remedy>> = {
  challenge: "allow_verified_agents",
  blocked: "allow_ai_user_agents",
  not_found: "check_url",
  status: "serve_page",
  unreachable: "serve_page",
};

/** A body limit in bytes, as the scanner writes it. */
const byteCount = /^[0-9]{1,15}$/;

/** Each value that a failure text names is valid. */
const hasValidBindings = (stored: StoredCheckpoint, { blocker }: PageFailureMessages): boolean => {
  const { limit = "", host = "" } = failureBindings(stored, blocker);
  return (
    (!Str.includes("%{limit}")(blocker.msgid) || byteCount.test(limit)) &&
    (!Str.includes("%{host}")(blocker.msgid) || validDnsHost(host))
  );
};

/** The texts of a failure cause. Without a valid host, the text of a redirect names no host. */
const failureOf = (
  stored: StoredCheckpoint,
  cause: string | undefined,
): PageFailureMessages | undefined => {
  const failure = cause === undefined ? undefined : pageFailureMessages.get(cause);
  if (failure === undefined || hasValidBindings(stored, failure)) {
    return failure;
  }
  return cause === "interstitial"
    ? pageFailureMessages.get("interstitial_without_host")
    : undefined;
};

/**
 * The checkpoint with texts that hold no value of the site that is not valid.
 * The texts of a redirect to another site name its host, so they always are
 * the texts of the gate. Without a valid limit, the text of a large page
 * would show the placeholder or a site value.
 */
const safeCheckpoint = (
  checkpoint: typeof PageCheckpoint.Type,
  cause: string | undefined,
  hasTexts: boolean,
  texts: { readonly blocker: string; readonly remedy: string },
): typeof PageCheckpoint.Type => {
  const safe = { ...checkpoint, details: texts.blocker, recommendation: texts.remedy };
  switch (cause) {
    case "interstitial":
      return { ...safe, fix: { ...checkpoint.fix, summary: texts.remedy } };
    case "body_too_large":
      return hasTexts ? checkpoint : safe;
    default:
      return checkpoint;
  }
};

/** The failed access gate of the report. */
export const pageGateOf = (
  context: Context,
  stored: StoredCheckpoint,
  checkpoint: typeof PageCheckpoint.Type,
): FailedGate => {
  const reason = gateReasonOf(stored);
  const status = gateStatus(stored);
  const blocker = blockerOf(reason, status);
  const cause = reason === "access_error" ? pageFailureCause(stored) : undefined;
  const failure = failureOf(stored, cause);
  const blockerMessage = failure?.blocker ?? pageBlockerMessages[blocker];
  const remedyMessage = failure?.remedy ?? pageRemedyMessages[remedies[blocker]];
  const robots = context.stored.get("1.2");
  const message = messageV4(context, blockerMessage, {
    ...failureBindings(stored, blockerMessage),
    ...(Str.includes("%{status}")(blockerMessage.msgid) ? { status: String(status) } : {}),
  });
  const remedy = messageV4(context, remedyMessage, failureBindings(stored, remedyMessage));
  return {
    passed: false,
    checkpoint: safeCheckpoint(checkpoint, cause, failure !== undefined, {
      blocker: message.text,
      remedy: remedy.text,
    }),
    blocker: {
      reason,
      reason_code: safeReason(stored.reason_code ?? null),
      http_status: status,
      message,
    },
    remedy: { id: remedies[blocker], message: remedy },
    robots_policy: {
      // A page scan does not run 1.1: robots.txt is a fact of the origin.
      robots_txt: null,
      ai_crawler_directives: robots?.status ?? null,
      ...pageRobotsGroups(robots),
    },
  };
};
