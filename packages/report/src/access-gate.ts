/**
 * The access gate of methodology 2027-01 in the report.
 *
 * When the gate checkpoint fails, the scanner read a challenge, block or
 * error page and not the site. This holds also when a checker failed too and
 * the outcome is `incomplete`. Every checkpoint behind the gate then describes that page.
 * So a not-measurable report carries only the access evidence: the blocker,
 * the one remedy and the robots.txt policy. Every output (contract 4.0, the
 * 3.2 and v1 views, the Markdown and prompt exports, the ranking projection)
 * reads the scan through this module.
 *
 * Each blocker and each remedy is a message of the `scanner` catalog with
 * bindings. A test checks that each message has an English and a Dutch text.
 */
import type { ScanTarget } from "@isagentready/scanner/checker";
import type { CheckpointResult as CatalogResult } from "@isagentready/scanner/checkpoint-catalog/result";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import { isContractV4Scan, storedCheckpoints } from "./generation.ts";
import type { Locale } from "./routes.ts";
import type { StoredCheckpoint, StoredScan } from "./stored-scan.ts";

/** The outcome reasons of a failed gate. */
export type GateReason = "access_challenge" | "access_blocked" | "access_error";

/** The remedies of a failed gate. Each ends with a new scan. */
export type GateRemedy = "allow_verified_agents" | "allow_ai_user_agents" | "serve_homepage";

/** A message of the `scanner` catalog: its identifier and its English source text. */
export interface GateMessage {
  readonly id: string;
  readonly msgid: string;
}

/** The blocker message of each kind of failed gate. */
export const blockerMessages = {
  challenge: {
    id: "scanner_the_homepage_answered_the_scanner_with_1558ba29",
    msgid:
      "The homepage answered the scanner with a bot challenge. The scanner could not read the site, so the site has no score.",
  },
  blocked: {
    id: "scanner_the_homepage_answered_the_scanner_with_187844b4",
    msgid:
      "The homepage answered the scanner with HTTP %{status}. The site blocks automated access, so the site has no score.",
  },
  status: {
    id: "scanner_the_homepage_answered_the_scanner_with_8312fe8f",
    msgid:
      "The homepage answered the scanner with HTTP %{status}. The scanner could not read the site, so the site has no score.",
  },
  unreachable: {
    id: "scanner_the_scanner_did_not_receive_the_975c6d08",
    msgid:
      "The scanner did not receive the homepage. The scanner could not read the site, so the site has no score.",
  },
} as const satisfies Readonly<Record<string, GateMessage>>;

/** The message of each remedy. */
export const remedyMessages = {
  allow_verified_agents: {
    id: "scanner_let_verified_agents_fetch_your_public_344dd1e4",
    msgid:
      "Let verified agents fetch your public pages without a CAPTCHA or JavaScript challenge. Keep your rate limits. Then scan the site again.",
  },
  allow_ai_user_agents: {
    id: "scanner_allow_known_ai_user_agents_in_6b4e9c32",
    msgid:
      "Allow known AI user agents in your WAF or CDN rules, so that the homepage answers with HTTP 200. Then scan the site again.",
  },
  serve_homepage: {
    id: "scanner_make_the_homepage_answer_bot_requests_853c7e3f",
    msgid: "Make the homepage answer bot requests with HTTP 200. Then scan the site again.",
  },
} as const satisfies Readonly<Record<GateRemedy, GateMessage>>;

/** The blocker and the remedy of a homepage that the scanner could not read, for one cause. */
interface PageFailureMessages {
  readonly blocker: GateMessage;
  readonly remedy: GateMessage;
}

/**
 * The texts of checkpoint 1.8 for a homepage that the scanner did not
 * receive, or that is a page before the site (`interstitial`), by the cause
 * in `observed.page_failure`. The blocker is the
 * details text of 1.8; the remedy is its advice with the rescan step. A cause
 * without its own texts ("other"), and a scan from before the cause existed,
 * keep the general messages.
 */
export const pageFailureMessages = {
  body_too_large: {
    blocker: {
      id: "scanner_a_response_for_the_homepage_the_eb8bd4f0",
      msgid:
        "A response for the homepage (the page or a redirect) is larger than the scanner limit of %{limit} bytes, so the scanner did not read it.",
    },
    remedy: {
      id: "scanner_make_each_response_for_the_homepage_999d0ee1",
      msgid:
        "Make each response for the homepage, redirects included, smaller than %{limit} bytes. Move large inline data, styles and scripts to separate files. Then scan the site again.",
    },
  },
  redirect_downgrade: {
    blocker: {
      id: "scanner_the_homepage_redirects_from_https_to_d9e72537",
      msgid:
        "The homepage redirects from HTTPS to HTTP. The scanner does not follow a redirect to an insecure URL.",
    },
    remedy: {
      id: "scanner_redirect_https_requests_to_an_https_f92b00e2",
      msgid: "Redirect HTTPS requests to an HTTPS URL. Then scan the site again.",
    },
  },
  redirect_limit: {
    blocker: {
      id: "scanner_the_homepage_redirects_in_a_loop_33356225",
      msgid:
        "The homepage redirects in a loop or too many times, so the scanner did not reach a page.",
    },
    remedy: {
      id: "scanner_make_the_homepage_answer_after_at_f55c6115",
      msgid:
        "Make the homepage answer after at most a few redirects, without a loop. Then scan the site again.",
    },
  },
  tls_error: {
    blocker: {
      id: "scanner_the_tls_connection_to_the_site_fe5b33c3",
      msgid: "The TLS connection to the site failed, so the scanner did not receive the page.",
    },
    remedy: {
      id: "scanner_check_the_tls_certificate_valid_not_6698c533",
      msgid:
        "Check the TLS certificate (valid, not expired, complete chain) and the TLS configuration of the server. Then scan the site again.",
    },
  },
  connection_closed: {
    blocker: {
      id: "scanner_the_server_closed_the_connection_before_f7183482",
      msgid: "The server closed the connection before the scanner received the complete page.",
    },
    remedy: {
      id: "scanner_check_that_the_server_sends_the_02c26a1b",
      msgid:
        "Check that the server sends the complete page, and that the server, CDN or firewall does not close connections from automated clients. Then scan the site again.",
    },
  },
  unreadable_response: {
    blocker: {
      id: "scanner_the_server_sent_a_response_that_b879c8ec",
      msgid:
        "The server sent a response that the scanner cannot read: an invalid Content-Length, an unsupported content encoding, or a compressed body that does not decode.",
    },
    remedy: {
      id: "scanner_send_a_valid_content_length_the_5b9f0bac",
      msgid:
        "Send a valid Content-Length. The scanner asks for a body without compression (Accept-Encoding: identity), so send the body without a content encoding. Then scan the site again.",
    },
  },
  interstitial: {
    blocker: {
      id: "scanner_the_homepage_redirects_to_a_page_fe49af35",
      msgid:
        "The homepage redirects to a page on %{host} that comes before the site, such as a consent or login page. The scanner read that page and not the site.",
    },
    remedy: {
      id: "scanner_serve_the_homepage_at_its_own_6db2aad7",
      msgid:
        "Serve the homepage at its own address without a redirect to %{host}. If that page asks for a login, make the homepage public. If it asks for consent, show that step on the homepage itself. Then scan the site again.",
    },
  },
} as const satisfies Readonly<Record<string, PageFailureMessages>>;

const fieldOf = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null && !Arr.isArray(value)
    ? Reflect.get(value, key)
    : undefined;

const failureMessages: Readonly<Record<string, PageFailureMessages>> = pageFailureMessages;

/** The cause of a page that the scanner did not receive or did not take as the page, or `undefined`. */
export const pageFailureCause = (checkpoint: StoredCheckpoint): string | undefined => {
  if (checkpoint.reason_code === "homepage_interstitial") {
    return "interstitial";
  }
  const failure = fieldOf(checkpoint.observed, "page_failure");
  return typeof failure === "string" ? failure : undefined;
};

/** The texts of the page failure of a failed gate, or `undefined` for another failure. */
const pageFailureOf = (checkpoint: StoredCheckpoint): PageFailureMessages | undefined => {
  const failure = pageFailureCause(checkpoint);
  return failure !== undefined && Rec.has(failureMessages, failure)
    ? failureMessages[failure]
    : undefined;
};

/** The bindings that a page failure message can name: the body limit and the host of the page before the site. */
const failureBindingNames = ["limit", "host"] as const;

/** The bindings of a page failure message: the stored value of each name in the message. */
export const failureBindings = (
  checkpoint: StoredCheckpoint,
  message: GateMessage,
): Readonly<Record<string, string>> =>
  Rec.fromEntries(
    Arr.flatMap(failureBindingNames, (name) => {
      const value =
        fieldOf(checkpoint.recommendation_bindings, name) ??
        fieldOf(checkpoint.details_bindings, name);
      return Str.includes(`%{${name}}`)(message.msgid) && typeof value === "string"
        ? [[name, value] as const]
        : [];
    }),
  );

/** The remedy message of a failed gate and its bindings. */
export const remedyMessageOf = (
  checkpoint: StoredCheckpoint,
  remedy: GateRemedy,
): { readonly message: GateMessage; readonly bindings: Readonly<Record<string, string>> } => {
  const failure = pageFailureOf(checkpoint);
  return failure === undefined
    ? { message: remedyMessages[remedy], bindings: {} }
    : { message: failure.remedy, bindings: failureBindings(checkpoint, failure.remedy) };
};

/** The expected state of 1.8 for a page before the site. That page itself answers with HTTP 200. */
const interstitialExpected: Readonly<Record<ScanTarget, string>> = {
  site: "The home page of the site, without a redirect to another site",
  page: "This page, without a redirect to another site",
};

/** Checks the address after the redirects: the page before the site also answers with HTTP 200. */
const interstitialCommand = "curl -sSL -o /dev/null -w '%{url_effective}\\n' https://{domain}/";
const interstitialExpect: Readonly<Record<Locale, string>> = {
  en: "An address on your own site, not on another site",
  nl: "Een adres op je eigen site, niet op een andere site",
};

/**
 * The catalog result of 1.8 for a page before the site. The catalog tells how
 * to unblock bots, which does not help here, so the fix is the advice of the
 * checkpoint itself, and the verify texts look for the redirect. Both are in
 * the locale of the report. Every other result stays.
 */
export const withInterstitialFix = <Result extends CatalogResult | null>(
  result: Result,
  reasonCode: unknown,
  advice: string | null,
  { target, locale }: { readonly target: ScanTarget; readonly locale: Locale } = {
    target: "site",
    locale: "en",
  },
): Result | CatalogResult =>
  result === null || reasonCode !== "homepage_interstitial"
    ? result
    : {
        ...result,
        fix: { ...result.fix, summary: advice ?? "", steps: [] },
        verify: {
          ...result.verify,
          command: interstitialCommand,
          expect: interstitialExpect[locale],
        },
        expected: interstitialExpected[target],
      };

const remedies: Readonly<Record<GateReason, GateRemedy>> = {
  access_challenge: "allow_verified_agents",
  access_blocked: "allow_ai_user_agents",
  access_error: "serve_homepage",
};

/** The blocker of a failed gate, before the builder translates its message. */
export interface GateBlocker {
  readonly reason: GateReason;
  readonly reason_code: string | null;
  readonly http_status: number | null;
  readonly message: GateMessage;
  readonly bindings: Readonly<Record<string, string>>;
  readonly remedy: GateRemedy;
}

/** The HTTP status that the gate checkpoint recorded; 0 when the scanner received no page. */
export const gateStatus = (checkpoint: StoredCheckpoint): number | null => {
  const observed = checkpoint.observed;
  const status: unknown =
    typeof observed === "object" && observed !== null && !Arr.isArray(observed)
      ? Reflect.get(observed, "http_status")
      : undefined;
  return typeof status === "number" && Number.isInteger(status) && status >= 0 && status <= 999
    ? status
    : null;
};

const messageOf = (reason: GateReason, status: number | null): GateMessage => {
  switch (reason) {
    case "access_challenge":
      return blockerMessages.challenge;
    case "access_blocked":
      return status === null ? blockerMessages.unreachable : blockerMessages.blocked;
    case "access_error":
      return status === null || status === 0 ? blockerMessages.unreachable : blockerMessages.status;
    default: {
      const exhaustive: never = reason;
      return exhaustive;
    }
  }
};

/** The blocker of a failed gate with its outcome reason. */
export const gateBlocker = (checkpoint: StoredCheckpoint, reason: GateReason): GateBlocker => {
  const status = gateStatus(checkpoint);
  const failure = reason === "access_error" ? pageFailureOf(checkpoint) : undefined;
  const message = failure?.blocker ?? messageOf(reason, status);
  return {
    reason,
    reason_code: checkpoint.reason_code ?? null,
    http_status: status,
    message,
    bindings:
      failure === undefined
        ? Str.includes("%{status}")(message.msgid)
          ? { status: String(status) }
          : {}
        : failureBindings(checkpoint, message),
    remedy: remedies[reason],
  };
};

const gateId = version202701.gate.id;

/** The stored gate checkpoint of a 2027-01 scan when it failed, else `undefined`. */
export const failedGate = (scan: StoredScan): StoredCheckpoint | undefined => {
  const gate = isContractV4Scan(scan) ? storedCheckpoints(scan).get(gateId) : undefined;
  return gate?.status === "fail" ? gate : undefined;
};

/** The outcome reason of a failed gate, by its reason code, as the headline scoring gives it. */
export const gateReasonOf = (gate: StoredCheckpoint): GateReason => {
  const reason =
    gate.reason_code == null ? undefined : version202701.gate.reasons.get(gate.reason_code);
  return reason === "access_challenge" || reason === "access_blocked" ? reason : "access_error";
};

/**
 * The checkpoints that an output of contract 3.2 keeps for a scan whose gate
 * failed: the gate and the robots.txt evidence (1.1 and 1.2). The scanner
 * fetches robots.txt on its own, so that evidence still describes the site.
 */
const evidenceBeforeGate: ReadonlyArray<string> = [gateId, "1.1", "1.2"];

/** True when an output of a failed gate keeps the checkpoint. */
export const isVisibleBehindFailedGate = (id: string): boolean =>
  Arr.contains(evidenceBeforeGate, id);

/**
 * The stored scan that an output may show. A scan whose gate failed keeps
 * only its gate and robots.txt checkpoints; every other row describes the
 * page that blocked the scanner. Any other scan stays as it is.
 */
export const visibleScan = (scan: StoredScan): StoredScan =>
  failedGate(scan) === undefined
    ? scan
    : {
        ...scan,
        categories: Arr.map(scan.categories, (category) => ({
          ...category,
          checkpoints: Arr.filter(category.checkpoints, (checkpoint) =>
            isVisibleBehindFailedGate(checkpoint.checkpoint_id),
          ),
        })),
      };

/**
 * The blocker sentence of a failed gate in the locale of a report, for the
 * `access_blockers` of contract 3.2. `translate` fills the bindings.
 */
export const blockerAccessTitle = (
  gate: StoredCheckpoint,
  translate: (msgid: string, bindings: Readonly<Record<string, string>>) => string,
): string => {
  const blocker = gateBlocker(gate, gateReasonOf(gate));
  return translate(blocker.message.msgid, blocker.bindings);
};

// ── The robots.txt policy ─────────────────────────────────────────────────

const shortText = (limit: number) =>
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(limit));

/** The most groups that the report shows. */
const groupLimit = 20;

/** The most directives of one group that the report shows. 1.2 records the same number. */
const directiveLimit = 20;

const storedRule = Schema.String.check(Schema.isPattern(/^(allow|disallow) \P{Cc}{0,256}$/u));

/** One stored group of 1.2 (`policy_groups`), as the scanner writes it. */
const StoredGroup = Schema.Struct({
  user_agent: Schema.NullOr(shortText(128)),
  agents: Schema.Array(shortText(128)),
  rules: Schema.Array(storedRule),
  rule_count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

const decodeGroup = Schema.decodeUnknownOption(StoredGroup);

/** One group of the robots.txt policy in the report. */
export interface RobotsGroup {
  readonly user_agent: string | null;
  readonly agents: ReadonlyArray<string>;
  readonly directives: ReadonlyArray<{
    readonly directive: "allow" | "disallow";
    readonly path: string;
  }>;
  readonly truncated: boolean;
}

/** The robots.txt groups of 1.2, and whether a stored group was left out. */
export interface RobotsGroups {
  readonly groups: ReadonlyArray<RobotsGroup>;
  readonly truncated: boolean;
}

const directiveOf = (rule: string): RobotsGroup["directives"][number] =>
  Str.startsWith("allow ")(rule)
    ? { directive: "allow", path: Str.slice("allow ".length)(rule) }
    : { directive: "disallow", path: Str.slice("disallow ".length)(rule) };

/**
 * The robots.txt groups that the AI crawlers follow, from the evidence of
 * 1.2. A group with more rules than it shows is `truncated`. A stored value
 * that is not a valid group drops out and makes the policy `truncated`.
 */
export const robotsGroups = (checkpoint: StoredCheckpoint | undefined): RobotsGroups => {
  const observed = checkpoint?.observed;
  const stored: unknown =
    typeof observed === "object" && observed !== null && !Arr.isArray(observed)
      ? Reflect.get(observed, "policy_groups")
      : undefined;
  const entries: ReadonlyArray<unknown> = Arr.isArray(stored) ? stored : [];
  const groups = Arr.flatMap(entries, (value) => {
    const group = decodeGroup(value);
    return group._tag === "None" ? [] : [group.value];
  });
  const shown = Arr.take(groups, groupLimit);
  return {
    truncated: shown.length < entries.length,
    groups: Arr.map(shown, (group) => {
      const directives = Arr.map(Arr.take(group.rules, directiveLimit), directiveOf);
      return {
        user_agent: group.user_agent,
        agents: Arr.take(group.agents, 64),
        directives,
        truncated: group.rule_count > directives.length,
      };
    }),
  };
};
