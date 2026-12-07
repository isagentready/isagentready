import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { TestClock } from "effect/testing";
import { emailOptedIn, emailVerified, Leads } from "../src/Leads.ts";
import { withDatabase } from "./support/layers.ts";

const layer = withDatabase(Leads.layer);

describe("Leads.findOrCreate", () => {
  it.effect("creates a new lead with the default source", () =>
    Effect.gen(function* () {
      const leads = yield* Leads;
      const { lead, created } = yield* leads.findOrCreate({ email: "test@example.com" });
      expect(created).toBe(true);
      expect(lead.email).toBe("test@example.com");
      expect(lead.source).toBe("isagentready");
      expect(lead.company_name).toBeNull();
    }).pipe(Effect.provide(layer)),
  );

  it.effect("returns the existing lead for the same e-mail address, in any case", () =>
    Effect.gen(function* () {
      const leads = yield* Leads;
      const first = yield* leads.findOrCreate({ email: "Same@Example.com" });
      const second = yield* leads.findOrCreate({ email: "same@example.COM" });
      // The lead keeps the entered form and finds the second form by the key.
      expect(first.lead.email).toBe("Same@Example.com");
      expect(first.lead.email_key).toBe("same@example.com");
      expect(second.created).toBe(false);
      expect(second.lead.id).toBe(first.lead.id);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("fills the company name of an existing lead that has none", () =>
    Effect.gen(function* () {
      const leads = yield* Leads;
      yield* leads.findOrCreate({ email: "a@example.com" });
      const { lead } = yield* leads.findOrCreate({ email: "a@example.com", companyName: "Acme" });
      expect(lead.company_name).toBe("Acme");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("does not overwrite an existing company name", () =>
    Effect.gen(function* () {
      const leads = yield* Leads;
      yield* leads.findOrCreate({ email: "a@example.com", companyName: "Original" });
      const { lead } = yield* leads.findOrCreate({ email: "a@example.com", companyName: "New" });
      expect(lead.company_name).toBe("Original");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("does not add a company name to a verified lead", () =>
    Effect.gen(function* () {
      const leads = yield* Leads;
      const { lead } = yield* leads.findOrCreate({ email: "a@example.com" });
      yield* leads.markVerified(lead.id);
      const again = yield* leads.findOrCreate({ email: "a@example.com", companyName: "Acme" });
      expect(again.lead.company_name).toBeNull();
    }).pipe(Effect.provide(layer)),
  );

  // Two requests for one new address: the unique index decides, both get one lead.
  it.effect("gives two concurrent requests one lead", () =>
    Effect.gen(function* () {
      const leads = yield* Leads;
      const [left, right] = yield* Effect.all(
        [
          leads.findOrCreate({ email: "race@example.com" }),
          leads.findOrCreate({ email: "race@example.com" }),
        ],
        { concurrency: 2 },
      );
      expect(left.lead.id).toBe(right.lead.id);
      expect(Number(left.created) + Number(right.created)).toBe(1);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Leads lookups", () => {
  it.effect("finds a lead by id and by e-mail address, and nothing for unknown values", () =>
    Effect.gen(function* () {
      const leads = yield* Leads;
      const { lead } = yield* leads.findOrCreate({ email: "find@example.com" });
      expect(Option.getOrNull(yield* leads.get(lead.id))?.email).toBe("find@example.com");
      expect(Option.getOrNull(yield* leads.getByEmail("FIND@example.com"))?.id).toBe(lead.id);
      expect(Option.isNone(yield* leads.get("00000000-0000-4000-8000-000000000000"))).toBe(true);
      expect(Option.isNone(yield* leads.getByEmail("nobody@example.com"))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );
});

describe("Leads verification and unsubscribe", () => {
  it.effect("verifies once and keeps the first time", () =>
    Effect.gen(function* () {
      const leads = yield* Leads;
      const { lead } = yield* leads.findOrCreate({ email: "v@example.com" });
      expect(emailVerified(lead)).toBe(false);
      yield* TestClock.setTime(1_000);
      const first = Option.getOrThrow(yield* leads.markVerified(lead.id));
      yield* TestClock.setTime(2_000);
      const second = Option.getOrThrow(yield* leads.markVerified(lead.id));
      expect(first.email_verified_at).toBe(1_000);
      expect(second.email_verified_at).toBe(1_000);
      expect(emailVerified(second)).toBe(true);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("unsubscribes a lead, and an unknown id changes nothing", () =>
    Effect.gen(function* () {
      const leads = yield* Leads;
      const { lead } = yield* leads.findOrCreate({ email: "u@example.com" });
      expect(emailOptedIn(lead)).toBe(true);
      const unsubscribed = Option.getOrThrow(yield* leads.unsubscribe(lead.id));
      expect(emailOptedIn(unsubscribed)).toBe(false);
      expect(Option.isNone(yield* leads.unsubscribe("00000000-0000-4000-8000-000000000000"))).toBe(
        true,
      );
    }).pipe(Effect.provide(layer)),
  );

  // Validation at the boundary: an invalid address is a typed error, and no row is written.
  it.effect("refuses an invalid address with a typed error", () =>
    Effect.gen(function* () {
      const leads = yield* Leads;
      const error = yield* Effect.flip(leads.findOrCreate({ email: '"quoted"@example.com' }));
      expect(error).toMatchObject({
        _tag: "@isagentready/email-address/InvalidEmailAddress",
        reason: "local_part",
      });
      expect(Option.isNone(yield* leads.getByEmail('"quoted"@example.com'))).toBe(true);
    }).pipe(Effect.provide(layer)),
  );
});
