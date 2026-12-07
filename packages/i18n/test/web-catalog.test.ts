import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { messageId } from "../src/message-id.ts";
import { locales } from "../src/paraglide/runtime.js";
import { parseCatalog } from "../scripts/catalog.ts";

/**
 * The `web` domain has no Gettext source, so the parity test does not cover it. These checks
 * keep its hand-written catalog in the format of the converted catalogs.
 */
const catalog = parseCatalog(
  JSON.parse(readFileSync(path.join(import.meta.dirname, "../catalog/web.json"), "utf8")),
);

describe("the web catalog", () => {
  it("is a valid catalog of the web domain", () => {
    expect(typeof catalog).not.toBe("string");
    expect(typeof catalog === "string" ? null : catalog.domain).toBe("web");
  });

  it("gives each message the identifier of its msgid and a text in each locale", () => {
    const messages = typeof catalog === "string" ? [] : catalog.messages;
    expect(messages.length).toBeGreaterThan(0);
    for (const message of messages) {
      expect(message.id).toBe(messageId("web", message.msgid, message.context));
      for (const locale of locales) {
        const forms = message.translations[locale] ?? [];
        expect(forms.length).toBe(message.plural === null ? 1 : 2);
        expect(forms.every((form) => form.trim() !== "")).toBe(true);
      }
    }
  });
});
