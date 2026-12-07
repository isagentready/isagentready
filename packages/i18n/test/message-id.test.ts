import { describe, expect, it } from "vite-plus/test";
import { fnv1a32, messageId, messageSlug } from "../src/message-id.ts";

describe("fnv1a32", () => {
  it("matches the published FNV-1a test vectors", () => {
    expect(fnv1a32("")).toBe("811c9dc5");
    expect(fnv1a32("a")).toBe("e40c292c");
    expect(fnv1a32("foobar")).toBe("bf9cf968");
  });

  it("hashes the UTF-8 bytes", () => {
    expect(fnv1a32("é")).not.toBe(fnv1a32("e"));
  });
});

describe("messageSlug", () => {
  it("keeps the first six words in lowercase ASCII", () => {
    expect(messageSlug("Héllo, World! This is a long sentence")).toBe("hello_world_this_is_a_long");
  });

  it("keeps the placeholder names", () => {
    expect(messageSlug("%{count} min read")).toBe("count_min_read");
  });
});

describe("messageId", () => {
  it("joins the domain, the slug and the hash of context and msgid", () => {
    expect(messageId("scanner", "A2A Agent Card")).toBe(
      `scanner_a2a_agent_card_${fnv1a32("\u0004A2A Agent Card")}`,
    );
  });

  it("gives a different identifier for a different context", () => {
    expect(messageId("default", "Open", "button")).not.toBe(messageId("default", "Open"));
  });

  it("uses only the hash when the msgid has no letters or digits", () => {
    expect(messageId("default", "-")).toBe(`default_${fnv1a32("\u0004-")}`);
  });
});
