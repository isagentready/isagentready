import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { Offer, OrderView } from "../src/model.ts";

const validOrder: OrderView = {
  id: "0b0c1f4e-7f9a-4c55-9a39-4f1f7c3c2d10",
  url: "https://example.com/",
  state: "completed",
  orderStatus: "paid",
  maxPages: 100,
  progress: null,
  queuePlace: null,
  canResume: false,
  canStartNew: false,
  retryAvailable: false,
  retryExhausted: false,
  recheckUntil: 1_797_417_000_000,
  report: {
    overallScore: 72.4,
    scanned: 1,
    unavailable: 0,
    limit: 100,
    truncated: false,
    methodologyVersion: "2027-01",
    coreFindings: [
      {
        id: "3.2",
        title: "Headings",
        recommendation: "Fix the headings",
        why: null,
        codeExample: "<h1>Title</h1>",
        references: [{ title: "Guide", url: "https://example.org/guide" }],
        affected: [{ url: "https://example.com/", detail: "Missing H1" }],
        affectedTotal: 1,
      },
    ],
    optionalFindings: [],
    pages: [{ url: "https://example.com/", status: "completed", score: 72.4, error: null }],
    pagesTotal: 1,
  },
  incomplete: false,
  comparison: {
    comparable: true,
    coverageChanged: false,
    resolved: 1,
    new: 0,
    regressed: 0,
  },
  live: false,
};

describe("site-audit-page wire models", () => {
  it("accepts a valid OrderView and rejects missing orderStatus", () => {
    const isOrderView = Schema.is(OrderView);
    expect(isOrderView(validOrder)).toBe(true);
    const { orderStatus: _omitted, ...withoutStatus } = validOrder;
    expect(isOrderView(withoutStatus)).toBe(false);
  });

  it("accepts a valid Offer and rejects invalid plan counts", () => {
    const isOffer = Schema.is(Offer);
    expect(
      isOffer({
        available: true,
        plans: [{ id: "standard", amountCents: 3900, currency: "eur", maxPages: 100 }],
      }),
    ).toBe(true);
    expect(
      isOffer({
        available: true,
        plans: [{ id: "standard", amountCents: 39.5, currency: "eur", maxPages: 100 }],
      }),
    ).toBe(false);
  });
});
