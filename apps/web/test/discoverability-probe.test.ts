import { describe, expect, it } from "vite-plus/test";
import { buildPrompt, classifyAnswer } from "../public/tools/discoverability-probe.mjs";

const sameSiteProbe = {
  key: "brand_discovery",
  prompt: "Find the official website.",
  same_site_citation_required: true,
  allow_subdomains: false,
};

const subdomainProbe = {
  key: "developer_discovery",
  prompt: "Find the developer documentation.",
  same_site_citation_required: true,
  allow_subdomains: true,
};

const mentionProbe = {
  key: "recommendation_presence",
  prompt: "Describe when this website is relevant.",
  same_site_citation_required: false,
  allow_subdomains: false,
};

describe("discoverability probe runner", () => {
  describe("classifyAnswer with internationalized domain names", () => {
    it("matches a Unicode citation URL against a Unicode site domain", () => {
      expect(
        classifyAnswer(sameSiteProbe, "https://bücher.example/path", "bücher.example"),
      ).toEqual({
        status: "found",
        position: 1,
        citation_url: "https://xn--bcher-kva.example/path",
        urls: ["https://xn--bcher-kva.example/path"],
      });
    });

    it("matches a punycode citation URL against a Unicode site domain", () => {
      expect(
        classifyAnswer(sameSiteProbe, "https://xn--bcher-kva.example/path", "bücher.example"),
      ).toEqual({
        status: "found",
        position: 1,
        citation_url: "https://xn--bcher-kva.example/path",
        urls: ["https://xn--bcher-kva.example/path"],
      });
    });

    it("matches a Unicode citation URL against a punycode site domain", () => {
      expect(
        classifyAnswer(sameSiteProbe, "https://bücher.example/path", "xn--bcher-kva.example"),
      ).toEqual({
        status: "found",
        position: 1,
        citation_url: "https://xn--bcher-kva.example/path",
        urls: ["https://xn--bcher-kva.example/path"],
      });
    });

    it("ignores www prefixes, letter case, and trailing dots on Unicode domains", () => {
      expect(
        classifyAnswer(sameSiteProbe, "https://www.BÜCHER.example./path", "bücher.example"),
      ).toMatchObject({
        status: "found",
        position: 1,
      });

      expect(
        classifyAnswer(sameSiteProbe, "https://bücher.example/path", "www.BÜCHER.example."),
      ).toMatchObject({
        status: "found",
        position: 1,
      });
    });

    it("respects allow_subdomains for Unicode domains", () => {
      expect(
        classifyAnswer(subdomainProbe, "https://docs.bücher.example/guide", "bücher.example"),
      ).toMatchObject({
        status: "found",
        position: 1,
        citation_url: "https://docs.xn--bcher-kva.example/guide",
      });

      expect(
        classifyAnswer(sameSiteProbe, "https://docs.bücher.example/guide", "bücher.example"),
      ).toEqual({
        status: "not_found",
        position: null,
        citation_url: null,
        urls: ["https://docs.xn--bcher-kva.example/guide"],
      });
    });

    it("rejects unrelated hosts that contain the Unicode site domain", () => {
      expect(
        classifyAnswer(subdomainProbe, "https://notbücher.example/path", "bücher.example"),
      ).toMatchObject({
        status: "not_found",
        position: null,
        citation_url: null,
      });

      expect(
        classifyAnswer(subdomainProbe, "https://bücher.example.evil.net/path", "bücher.example"),
      ).toMatchObject({
        status: "not_found",
        position: null,
        citation_url: null,
      });
    });

    it("matches plain-text Unicode and punycode domain mentions when citations are optional", () => {
      expect(
        classifyAnswer(mentionProbe, "See bücher.example for books.", "bücher.example"),
      ).toEqual({
        status: "found",
        position: null,
        citation_url: null,
        urls: [],
      });

      expect(
        classifyAnswer(mentionProbe, "See xn--bcher-kva.example for books.", "bücher.example"),
      ).toEqual({
        status: "found",
        position: null,
        citation_url: null,
        urls: [],
      });

      expect(
        classifyAnswer(mentionProbe, "See bücher.example for books.", "xn--bcher-kva.example"),
      ).toEqual({
        status: "found",
        position: null,
        citation_url: null,
        urls: [],
      });

      expect(
        classifyAnswer(
          mentionProbe,
          "See notbücher.example and bücher.example.evil.net.",
          "bücher.example",
        ),
      ).toEqual({
        status: "not_found",
        position: null,
        citation_url: null,
        urls: [],
      });
    });

    it("handles decomposed Unicode, double www prefixes, and empty domains", () => {
      expect(
        classifyAnswer(mentionProbe, "See cafe\u0301.example for coffee.", "café.example"),
      ).toEqual({
        status: "found",
        position: null,
        citation_url: null,
        urls: [],
      });

      expect(
        classifyAnswer(sameSiteProbe, "https://www.www.bücher.example/path", "bücher.example"),
      ).toMatchObject({
        status: "not_found",
        position: null,
        citation_url: null,
      });

      expect(classifyAnswer(sameSiteProbe, "https://bücher.example/path", "")).toMatchObject({
        status: "not_found",
        position: null,
        citation_url: null,
      });

      expect(classifyAnswer(mentionProbe, "See bücher.example.", "")).toEqual({
        status: "not_found",
        position: null,
        citation_url: null,
        urls: [],
      });
    });

    it("preserves IDNA dot equivalents when matching plain-text host tokens", () => {
      expect(
        classifyAnswer(mentionProbe, "Visit bücher.example．other.example", "bücher.example"),
      ).toEqual({
        status: "not_found",
        position: null,
        citation_url: null,
        urls: [],
      });

      expect(
        classifyAnswer(mentionProbe, "Visit bücher.example。other.example", "bücher.example"),
      ).toEqual({
        status: "not_found",
        position: null,
        citation_url: null,
        urls: [],
      });

      expect(classifyAnswer(mentionProbe, "Visit bücher．example", "bücher.example")).toEqual({
        status: "found",
        position: null,
        citation_url: null,
        urls: [],
      });

      expect(classifyAnswer(mentionProbe, "Visit bücher。example", "bücher.example")).toEqual({
        status: "found",
        position: null,
        citation_url: null,
        urls: [],
      });

      expect(classifyAnswer(mentionProbe, "Visit bücher｡example", "bücher.example")).toEqual({
        status: "found",
        position: null,
        citation_url: null,
        urls: [],
      });
    });

    it("preserves IDNA contextual middle dots inside plain-text labels", () => {
      expect(classifyAnswer(mentionProbe, "Visit paral·lél.example.", "paral·lél.example")).toEqual(
        {
          status: "found",
          position: null,
          citation_url: null,
          urls: [],
        },
      );

      expect(classifyAnswer(mentionProbe, "Visit paral·lél.example.", "lél.example")).toEqual({
        status: "not_found",
        position: null,
        citation_url: null,
        urls: [],
      });
    });
  });

  describe("buildPrompt", () => {
    it("keeps a readable Unicode domain in the prompt text", () => {
      const prompt = buildPrompt(
        { site_prompt_template: "{prompt}\n\nSite: {domain}" },
        sameSiteProbe,
        "www.BÜCHER.example.",
      );
      expect(prompt).toBe("Find the official website.\n\nSite: bücher.example");
    });
  });
});
