import { expect, test } from "vite-plus/test";
import { localTimeText } from "./local-time-controller.ts";

test("formats the time of the visitor and keeps the visible UTC fallback", () => {
  const text = localTimeText({
    datetime: "2026-08-28T12:30:00Z",
    locale: "en",
    prefix: "Around",
    utcFallback: "2026-08-28 at 12:30 UTC",
    timeZone: "Europe/Amsterdam",
  });
  expect(text).toMatch(/^Around /);
  expect(text).toMatch(/Europe\/Amsterdam/);
  expect(text).toMatch(/UTC: 2026-08-28 at 12:30/);
});

test("keeps the server fallback for invalid input", () => {
  expect(
    localTimeText({
      datetime: "invalid",
      locale: "nl",
      prefix: "Rond",
      utcFallback: "28-08-2026 om 12:30 UTC",
      timeZone: "Europe/Amsterdam",
    }),
  ).toBe("Rond 28-08-2026 om 12:30 UTC");
});
