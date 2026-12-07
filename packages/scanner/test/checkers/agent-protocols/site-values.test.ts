/**
 * The rule for site values (a deliberate difference from Elixir): a reason
 * code or a message id never holds text from a scanned site, and each site
 * value in `observed`, `evidence` and `details_bindings` has a size limit.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { agentCheckout } from "../../../src/checkers/agent-protocols/agent-checkout.ts";
import { aiCatalog } from "../../../src/checkers/agent-protocols/ai-catalog.ts";
import {
  docsDiscoverability,
  errorResponses,
} from "../../../src/checkers/agent-protocols/api-hygiene.ts";
import { docsAnswerCheckpoint } from "../../../src/checkers/agent-protocols/docs-answer.ts";
import { checkSdkCli } from "../../../src/checkers/agent-protocols/sdk-cli.ts";
import { checkSkills } from "../../../src/checkers/agent-protocols/skills.ts";
import { field } from "../../../src/checkers/agent-protocols/extended-support.ts";
import { parseDocument } from "../../../src/html/parser.ts";
import { isJsonArray, type JsonValue } from "../../../src/json.ts";
import { siteValueLimits, truncationMarker } from "../../../src/site-values.ts";
import { makeStubFetcher } from "../../support/stub-fetcher.ts";
import { repeat } from "../../support/text.ts";
import { checkpointWith, textOf } from "./fixtures.ts";

const base = "https://example.com";
const marker = truncationMarker;
// The limits of `site-values.ts` in bytes. The values are ASCII, so a byte is a character.
const urlSize = siteValueLimits.url + Array.from(marker).length;
const nameSize = siteValueLimits.name + Array.from(marker).length;
const longPath = repeat("a", 5_000);
// A control character after the limit is cut with the rest of the value.
const controlPath = `${longPath}\u0007`;

/** The character count of a string member that ends with the marker, or -1. */
const sizeOf = (value: JsonValue | undefined): number =>
  typeof value === "string" && Str.endsWith(value, marker) ? Array.from(value).length : -1;

const member = (record: JsonValue | null | undefined, key: string): JsonValue | undefined =>
  field(record ?? undefined, key);

describe("site values", () => {
  it.effect("4.22 bounds the probe URL that holds the API base of the site", () =>
    Effect.gen(function* () {
      const checkpoint = yield* errorResponses(base, {
        servers: [{ url: `https://example.com/${longPath}` }],
        paths: { "/x": {} },
      }).pipe(Effect.provide(makeStubFetcher().layer));

      expect(checkpoint.status).toBe("skip");
      expect(sizeOf(member(checkpoint.evidence, "url"))).toBe(urlSize);
    }),
  );

  it("4.24 bounds the docs link and the page URL", () => {
    const pageUrl = `https://example.com/${longPath}`;
    const checkpoint = docsDiscoverability(
      parseDocument(`<a href="/docs/${longPath}">Docs</a>`),
      {},
      pageUrl,
      true,
      true,
    );

    expect(checkpoint.status).toBe("pass");
    expect(sizeOf(member(checkpoint.evidence, "link"))).toBe(urlSize);
    expect(sizeOf(member(checkpoint.details_bindings, "link"))).toBe(urlSize);
    expect(sizeOf(member(checkpoint.observed, "page_url"))).toBe(urlSize);
  });

  it.effect("4.27 bounds the checkout URL", () =>
    Effect.gen(function* () {
      const builder = yield* agentCheckout
        .probe("https://shop.example", `<a href="/checkout/${longPath}">Pay</a>`, true)
        .pipe(Effect.provide(makeStubFetcher().layer));
      const checkpoint = builder();

      expect(sizeOf(member(checkpoint.observed, "checkout_url"))).toBe(urlSize);
      expect(sizeOf(member(checkpoint.details_bindings, "checkout_url"))).toBe(urlSize);
    }),
  );

  it("4.28 bounds each install command", () => {
    const checkpoint = checkSdkCli(`<code>npx ${longPath}</code>`, [], null);
    const commands = member(checkpoint.observed, "install_commands");

    expect(checkpoint.status).toBe("partial");
    expect(isJsonArray(commands) ? sizeOf(commands[0]) : -1).toBe(nameSize);
    expect(sizeOf(member(checkpoint.details_bindings, "install_commands"))).toBe(nameSize);
  });

  it.effect("4.11 bounds the $schema value and keeps site text out of the message id", () =>
    Effect.gen(function* () {
      const schema = `%{url} ${longPath}`;
      const checkpoint = yield* checkSkills(base).pipe(
        Effect.provide(
          makeStubFetcher({
            json: {
              "https://example.com/.well-known/agent-skills/index.json": {
                $schema: schema,
                skills: [{ name: "x" }],
              },
            },
          }).layer,
        ),
      );

      expect(checkpoint.reason_code).toBe("skills_index_invalid_entries");
      expect(checkpoint.details).not.toContain("%{url} a");
      // A `$schema` names a schema URL, so it has the URL limit.
      expect(sizeOf(member(checkpoint.observed, "schema"))).toBe(urlSize);
      const note = member(checkpoint.details_bindings, "schema_note");
      expect(typeof note === "string" ? Array.from(note).length : -1).toBe(
        urlSize + Array.from("non-canonical $schema ()").length,
      );
    }),
  );

  it("4.30 bounds the URL of each sampled page", () => {
    const checkpoint = docsAnswerCheckpoint(checkpointWith({ id: "4.24", status: "pass" }), [
      { url: `https://example.com/${controlPath}`, status: 200, html: "<h1>x</h1>" },
    ]);
    const pages = member(checkpoint.observed, "pages");
    const first = isJsonArray(pages) ? pages[0] : undefined;

    expect(sizeOf(member(first ?? null, "url"))).toBe(urlSize);
  });

  it.effect("4.21 keeps site text out of the reason code and the message id", () =>
    Effect.gen(function* () {
      const url = "https://example.com/.well-known/ai-catalog.json";
      const checkpoint = yield* aiCatalog.check(base, {}, "", base).pipe(
        Effect.provide(
          makeStubFetcher({
            jsonResponse: {
              [url]: {
                status: 200,
                headers: { "content-type": "application/json" },
                final_url: url,
                body: { specVersion: "%{reason}; drop_table", entries: [] },
              },
            },
          }).layer,
        ),
      );

      expect(checkpoint.reason_code).toBe("ai_catalog_invalid_spec_version");
      expect(checkpoint.details).toBe(
        "No valid AI Catalog was verified at %{url}; reason: %{reason}.",
      );
      expect(textOf(checkpoint.evidence ?? undefined)).not.toContain("drop_table");
    }),
  );
});
