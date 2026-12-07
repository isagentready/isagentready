/**
 * Port of the methodology cases of `access_email_test.exs`: the alert
 * e-mail of a methodology change names the practices that need action.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import type { Locale } from "@isagentready/i18n";
import { accessEmail, alertEmail, channelVerificationEmail, recoveryEmail } from "../src/Emails.ts";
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
      expect(email.subject).toBe("Nieuwe AI-readinessrichtlijnen vragen aandacht voor example.com");
      expect(email.text).toContain("1 relevante nieuwe praktijk vraagt aandacht");
      expect(email.text).toContain("Markdown voor AI-agents");
      expect(email.text).not.toContain("Agent discovery document");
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
