/**
 * Port of the methodology cases of `access_email_test.exs`: the alert
 * e-mail of a methodology change names the practices that need action.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import type { Locale } from "@isagentready/i18n";
import {
  accessEmail,
  accessEmailChanged,
  alertEmail,
  channelVerificationEmail,
  recoveryEmail,
} from "../src/Emails.ts";
import { MonitoringConfig } from "../src/Services.ts";

const methodologyEmail = (
  locale: Locale,
  actionRequired: boolean,
  practices: ReadonlyArray<{ readonly name: string; readonly status: string }>,
) =>
  alertEmail({
    to: "owner@example.com",
    alert: {
      kind: "methodology_changed",
      inserted_at: 0,
      payload: { standards_update: { action_required: actionRequired, practices } },
    },
    site: { id: "site-123", locale },
    domain: "example.com",
  });

describe("Methodology e-mails", () => {
  it.effect("names only the new practices that need action", () =>
    Effect.gen(function* () {
      const email = yield* methodologyEmail("en", true, [
        { name: "Markdown response support", status: "fail" },
        { name: "Agent discovery document", status: "pass" },
      ]);
      expect(email.subject).toBe("New AI readiness guidance needs attention for example.com");
      expect(email.text).toContain("1 relevant new practice needs attention");
      expect(email.text).toContain("Markdown response support");
      expect(email.text).not.toContain("Agent discovery document");
      expect(email.text).toContain("This does not mean your site got worse");
    }).pipe(Effect.provide(MonitoringConfig.test)),
  );

  it.effect("confirms a site that already follows the new guidance", () =>
    Effect.gen(function* () {
      const email = yield* methodologyEmail("en", false, [
        { name: "Markdown response support", status: "pass" },
      ]);
      expect(email.subject).toBe(
        "You're up to date with new AI readiness guidance for example.com",
      );
      expect(email.text).toContain("already follows the relevant new guidance");
      expect(email.text).toContain("Markdown response support");
      expect(email.text).toContain("No action is needed");
    }).pipe(Effect.provide(MonitoringConfig.test)),
  );

  it.effect("uses a singular Dutch count", () =>
    Effect.gen(function* () {
      const email = yield* methodologyEmail("nl", true, [
        { name: "Markdown voor AI-agents", status: "partial" },
        { name: "Agent discovery document", status: "pass" },
      ]);
      expect(email.subject).toBe("Nieuwe AI-richtlijnen vragen aandacht voor example.com");
      expect(email.text).toContain("1 relevante nieuwe praktijk vraagt aandacht");
      expect(email.text).toContain("Markdown voor AI-agents");
      expect(email.text).not.toContain("Agent discovery document");
    }).pipe(Effect.provide(MonitoringConfig.test)),
  );
});

describe("Alert e-mails", () => {
  const alertOf = (
    kind: Parameters<typeof alertEmail>[0]["alert"]["kind"],
    update: Readonly<Record<string, unknown>> = {},
    domain = "example.com",
  ) =>
    alertEmail({
      to: "owner@example.com",
      alert: { kind, inserted_at: Date.UTC(2026, 11, 31), payload: { standards_update: update } },
      site: { id: "site 1", locale: "en" },
      domain,
    });
  const toneOf = (html: string | undefined) => /data-email-tone="([a-z]*)"/.exec(html ?? "")?.[1];

  it.effect("gives each alert its own subject and tone", () =>
    Effect.gen(function* () {
      const pass = { name: "New", status: "pass" };
      const fail = { name: "New", status: "fail" };
      const emails = yield* Effect.all([
        alertOf("regression"),
        alertOf("recovery"),
        alertOf("ownership_lost"),
        alertOf("methodology_changed", { action_required: true, practices: [fail] }),
        alertOf("methodology_changed", { action_required: false, practices: [pass] }),
        alertOf("methodology_changed", { action_required: false, practices: [] }),
        alertOf("methodology_changed", { practices: [pass] }),
      ]);
      const guidance = "AI readiness guidance was updated for example.com";
      expect(Arr.map(emails, (email) => [email.subject, toneOf(email.html)])).toEqual([
        ["Action needed: selected checks got worse for example.com", "danger"],
        ["Good news: selected checks recovered for example.com", "success"],
        ["Action needed: confirm site access for example.com", "danger"],
        ["New AI readiness guidance needs attention for example.com", "warning"],
        ["You're up to date with new AI readiness guidance for example.com", "success"],
        [guidance, "success"],
        [guidance, "success"],
      ]);
      for (const email of emails) {
        expect(email.text).toContain(": https://isagentready.test/en/monitoring/site+1");
        expect(email.html).toContain("2026");
      }
    }).pipe(Effect.provide(MonitoringConfig.test)),
  );

  it.effect("tells an expired confirmation and a failed proof apart in both languages", () =>
    Effect.gen(function* () {
      const textOf = (locale: "en" | "nl", payload: unknown) =>
        Effect.map(
          alertEmail({
            to: "owner@example.com",
            alert: { kind: "ownership_lost", inserted_at: Date.UTC(2026, 11, 31), payload },
            site: { id: "site", locale },
            domain: "example.com",
          }),
          (email) => email.text,
        );
      const failed = { event: "ownership_lost" };
      const expired = { ...failed, reason: "expired" };
      expect(yield* textOf("en", expired)).toContain("has expired, so scheduled checks cannot run");
      expect(yield* textOf("nl", expired)).toContain("is verlopen, daarom kunnen geplande");
      expect(yield* textOf("en", failed)).toContain("We can no longer confirm that you manage");
      expect(yield* textOf("nl", failed)).toContain("We kunnen niet meer bevestigen dat je");
    }).pipe(Effect.provide(MonitoringConfig.test)),
  );

  it.effect("names every practice when none needs action, and one without a name", () =>
    Effect.gen(function* () {
      const required = yield* alertOf("methodology_changed", {
        action_required: true,
        practices: [{ name: "First", status: "pass" }, { status: "pass" }],
      });
      expect(required.text).toContain("2 relevant new practices need attention");
      expect(required.text).toContain("First, New practice");
      const upToDate = yield* alertOf("methodology_changed", {
        action_required: false,
        practices: [
          { name: "First", status: "pass" },
          { name: "Second", status: "fail" },
        ],
      });
      expect(upToDate.text).toContain("First, Second");
    }).pipe(Effect.provide(MonitoringConfig.test)),
  );

  it.effect("keeps 253 characters of a domain and turns each line break into a space", () =>
    Effect.gen(function* () {
      const subject = (domain: string) =>
        Effect.map(alertOf("recovery", {}, domain), (email) => email.subject);
      const start = "Good news: selected checks recovered for ";
      expect(yield* subject(Str.repeat(253)("a"))).toBe(`${start}${Str.repeat(253)("a")}`);
      expect(yield* subject(Str.repeat(254)("a"))).toBe(`${start}${Str.repeat(253)("a")}…`);
      // The first code point of a blocked range is blocked too.
      expect(yield* subject("a\nb\rc\td\u202ae")).toBe(`${start}a b c de`);
    }).pipe(Effect.provide(MonitoringConfig.test)),
  );
});

describe("Link e-mails", () => {
  // The token is in the query, not in the fragment: the web Worker exchanges
  // it for a cookie on the first request, also without JavaScript.
  it.effect("put the token of each link in the query", () =>
    Effect.gen(function* () {
      const access = yield* accessEmail({
        to: "owner@example.com",
        locale: "nl",
        purpose: "setup",
        rawToken: "iar_access_a+b",
      });
      const recovery = yield* recoveryEmail({
        to: "owner@example.com",
        locale: "en",
        token: "v1.k.p.t",
      });
      const channel = yield* channelVerificationEmail({
        to: "owner@example.com",
        locale: "en",
        token: "v1.k.p.t",
      });
      expect(access.text).toContain(
        "https://isagentready.test/nl/monitoring/access?token=iar_access_a%2Bb",
      );
      expect(recovery.text).toContain(
        "https://isagentready.test/en/monitoring/recovery?token=v1.k.p.t",
      );
      expect(channel.text).toContain(
        "https://isagentready.test/en/monitoring/email/verify?token=v1.k.p.t",
      );
      for (const email of [access, recovery, channel]) {
        expect(email.text).not.toContain("#token=");
        expect(email.html).not.toContain("#token=");
      }
      // The button holds the link, so the text above it does not repeat it.
      const bodyOf = (html: string | undefined) =>
        /<p style="margin:0;[^>]*>\s*([^<]*?)\s*<\/p>/.exec(html ?? "")?.[1];
      expect(Arr.map([access, recovery, channel], (email) => bodyOf(email.html))).toEqual([
        "Gebruik deze link om je e-mailadres te bevestigen en monitoring te starten. Deze link verloopt over 30 minuten",
        "Confirm monitoring access recovery. This link expires in 30 minutes",
        "Confirm this email for monitoring alerts. This link expires in 24 hours",
      ]);
    }).pipe(Effect.provide(MonitoringConfig.test)),
  );
});

describe("Security notice", () => {
  it.effect("tells the previous address about the change, without a link to the site", () =>
    Effect.gen(function* () {
      const email = yield* accessEmailChanged({ to: "old@example.com", locale: "en" });
      expect(email.to).toBe("old@example.com");
      expect(email.subject).toBe("Your monitoring access email changed");
      expect(email.html).toContain(email.subject);
      expect(email.html).toContain("Security notice");
      expect(email.html).toContain(email.text);
      expect(email.text).not.toContain("/monitoring");
    }).pipe(Effect.provide(MonitoringConfig.test)),
  );

  it.effect("says that the previous management token stopped", () =>
    Effect.gen(function* () {
      const english = yield* accessEmailChanged({ to: "old@example.com", locale: "en" });
      expect(english.text).toContain("The previous token no longer works.");
      const dutch = yield* accessEmailChanged({ to: "old@example.com", locale: "nl" });
      expect(dutch.text).toContain("Het vorige token werkt niet meer.");
    }).pipe(Effect.provide(MonitoringConfig.test)),
  );
});

describe("Hostile outside text in e-mails", () => {
  it.effect(
    "strips header injection, control chars, direction overrides, markup and bounds length",
    () =>
      Effect.gen(function* () {
        const rtl = String.fromCodePoint(0x20_2e);
        const bell = String.fromCodePoint(7);
        const hostileDomain = `<img src=x onerror=alert(1)>\r\nBcc: evil@attacker.test${rtl}${bell}${Str.repeat(500)("a")}.example`;
        const hostilePractice = `<script>alert(1)</script>\r\nInjected: 1${rtl}${bell}${Str.repeat(500)("p")}`;
        const email = yield* alertEmail({
          to: "owner@example.com\r\nBcc: evil@attacker.test",
          alert: {
            kind: "methodology_changed",
            inserted_at: 0,
            payload: {
              standards_update: {
                action_required: true,
                practices: [{ name: hostilePractice, status: "fail" }],
              },
            },
          },
          site: { id: "site-123", locale: "en" },
          domain: hostileDomain,
        });
        expect(email.to).not.toMatch(/[\r\n]/);
        expect(email.subject).not.toMatch(/[\r\n]/);
        expect(email.subject).not.toContain(rtl);
        expect(email.subject).not.toContain(bell);
        expect(email.subject).not.toContain(Str.repeat(300)("a"));
        expect(email.text).not.toContain(rtl);
        expect(email.text).not.toContain(bell);
        expect(email.text).not.toContain(Str.repeat(300)("p"));
        expect(email.text).not.toContain("\r\nInjected:");
        expect(email.html).not.toContain("<img src=x");
        expect(email.html).not.toContain("<script>alert(1)");
        expect(email.html).not.toContain(rtl);
        expect(email.html).not.toContain(bell);
      }).pipe(Effect.provide(MonitoringConfig.test)),
  );
});
