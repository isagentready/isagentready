import { overwriteGetLocale, type Locale } from "@isagentready/i18n";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { aboutFaqs } from "../src/pages/about-faqs.ts";

let activeLocale: Locale = "en";
overwriteGetLocale(() => activeLocale);

afterEach(() => {
  activeLocale = "en";
});

describe("aboutFaqs", () => {
  it.each<Locale>(["en", "nl"])(
    "names Grok Build instead of Cursor in the MCP FAQ answer (%s)",
    (locale) => {
      activeLocale = locale;
      const faqs = aboutFaqs("isagentready", 59);
      const mcpFaq = faqs.find((faq) => faq.answer.includes("IsAgentReady MCP"));
      expect(mcpFaq).toBeDefined();
      expect(mcpFaq?.answer).toContain("Claude Code, Grok Build, Codex CLI");
      expect(mcpFaq?.answer).not.toContain("Cursor");
    },
  );
});
