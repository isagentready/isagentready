import { expect, it } from "@effect/vitest";
import type { PreparedMail } from "@isagentready/leads/Jobs";
import { mailboxId, type MailTrigger, reserveEvent } from "../src/reportMail/reservation.ts";

it("keeps the first mail event in each rolling window", () => {
  const saved = new Map<string, PreparedMail["message"]>();
  const accept = (trigger: MailTrigger, now: number) => {
    const key = mailboxId(trigger);
    const event = reserveEvent(trigger, saved.get(key), now);
    if (event !== null) saved.set(key, event);
    return event?.issuedAt;
  };
  const request = { requestId: "request", leadId: "lead", locale: "nl" } as const;
  const verification = { ...request, kind: "verification" } as const;
  expect(accept(verification, 299_990)).toBe(299_990);
  expect(accept(verification, 300_000)).toBeUndefined();
  expect(accept({ ...verification, locale: "en" }, 300_000)).toBe(300_000);
  expect(accept(verification, 599_989)).toBeUndefined();
  expect(accept(verification, 599_990)).toBe(599_990);
  const access = { ...request, kind: "access" } as const;
  expect(accept(access, 299_990)).toBe(299_990);
  expect(accept({ ...access, locale: "en" }, 359_989)).toBeUndefined();
  expect(accept(access, 359_990)).toBe(359_990);
  const ready = { ...request, kind: "ready" } as const;
  expect(accept(ready, 299_990)).toBe(299_990);
  expect(accept({ ...ready, locale: "en" }, 90_000_000)).toBeUndefined();
  expect(accept({ ...ready, requestId: "another" }, 90_000_000)).toBe(90_000_000);
});
