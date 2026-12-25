/** Port of `test/isagentready/tools/structured_data_validator_test.exs`, plus the bounds of the port. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as Str from "effect/String";
import * as Layer from "effect/Layer";
import {
  EmptyInput,
  InputTooLarge,
  NotHtml,
  ToolTimeout,
  UnexpectedStatus,
  Unreachable,
} from "../src/Errors.ts";
import { memoryToolQuota } from "../src/Quota.ts";
import { fetchHtml, validate, validateBounded } from "../src/internal/StructuredData.ts";
import {
  maxPasteBytes,
  validateFetchedPage,
  validatePastedInput,
} from "../src/StructuredDataValidator.ts";
import { parseTarget } from "../src/Target.ts";
import { makeStub, page } from "./support/stub-fetcher.ts";

const caller = { sessionId: null, clientIp: "203.0.113.9" };

const productHtml = `<html><head>
<script type="application/ld+json">
{"@context": "https://schema.org", "@type": "Product", "name": "Chair"}
</script>
</head></html>
`;

const stub = makeStub({
  page: {
    "https://example.com/product": page(productHtml, {
      headers: { "content-type": "text/html; charset=utf-8" },
      final_url: "https://example.com/product",
    }),
    "https://example.com/missing": page("", {
      status: 404,
      headers: {},
      final_url: "https://example.com/missing",
    }),
    "https://example.com/feed": page("{}", {
      headers: { "content-type": "application/json" },
      final_url: "https://example.com/feed",
    }),
    "https://example.com/plain": page(productHtml, { headers: {}, final_url: "" }),
    "https://example.com/moved": page(productHtml, {
      final_url: "https://www.example.com/product",
    }),
    "https://example.com/slow": Effect.as(Effect.sleep("21 seconds"), page(productHtml)),
  },
});

describe("validate with pasted JSON-LD", () => {
  it("reports types and the properties the scanner expects", () => {
    const report = validate(
      '{"@context": "https://schema.org", "@type": "Organization", "name": "Acme"}',
    );
    expect(report.types).toEqual(["Organization"]);
    expect(report.blocks).toHaveLength(1);
    expect(report.blocks[0]?.status).toBe("ok");
    expect(report.blocks[0]?.entities).toEqual([
      { types: ["Organization"], id: null, missing: [["Organization", ["url"]]], empty: [] },
    ]);
    expect(report.issueCount).toBe(1);
  });

  it("reports a parse error with its line and column", () => {
    const report = validate('{\n  "@context": "https://schema.org",\n  "@type": "WebSite",\n}');
    expect(report.types).toEqual([]);
    expect(report.issueCount).toBe(1);
    expect(report.blocks[0]).toMatchObject({
      status: "invalid_json",
      error: { line: 4, column: 1, reason: "unexpected_character" },
    });
  });

  it("reports an early end of the text", () => {
    expect(validate('{"@type": "Thing"').blocks[0]?.error).toEqual({
      line: 1,
      column: 18,
      reason: "unexpected_end",
    });
  });

  it("counts the column in characters, not in bytes", () => {
    expect(validate('{"name": "héé", }').blocks[0]?.error).toEqual({
      line: 1,
      column: 17,
      reason: "unexpected_character",
    });
  });

  it("flags a block without a schema.org context", () => {
    const report = validate(
      '{"@context": "https://example.org/vocab", "@type": "Thing", "name": "x"}',
    );
    expect(report.issueCount).toBe(1);
    expect(report.blocks[0]).toMatchObject({ status: "no_schema_context", entities: [] });
  });

  it("expands @graph and reports duplicate and empty properties", () => {
    const report = validate(`{"@context": "https://schema.org", "@graph": [
  {"@type": "WebSite", "name": "", "url": "https://example.com"},
  {"@type": "WebSite", "name": "Acme", "url": "https://example.com"}
]}`);
    expect(report.types).toEqual(["WebSite"]);
    // Two nodes of one type are valid JSON-LD, so only the empty name is an issue.
    expect(report.issueCount).toBe(1);
    expect(report.blocks[0]?.duplicateTypes).toEqual(["WebSite"]);
    expect(Arr.map(report.blocks[0]?.entities ?? [], (entity) => entity.empty)).toEqual([
      [["WebSite", ["name"]]],
      [],
    ]);
  });

  it("reads the JSON-LD scripts of the parsed page", () => {
    const block = '{"@context": "https://schema.org", "@type": "Thing"}';
    const report = validate(
      `<script type=application/ld+json>${block}</script><!-- <script type="application/ld+json">{</script> -->`,
    );
    expect(Arr.map(report.blocks, (item) => item.status)).toEqual(["ok"]);
  });

  it("keeps a string @id and drops another value", () => {
    const report = validate(
      '[{"@context": "https://schema.org", "@type": "Thing", "@id": "#a"}, {"@context": "https://schema.org", "@type": "Thing", "@id": 1}]',
    );
    expect(Arr.map(report.blocks[0]?.entities ?? [], (entity) => entity.id)).toEqual(["#a", null]);
  });
});

describe("validate with pasted HTML", () => {
  it("reads every JSON-LD script and keeps the valid blocks when one is broken", () => {
    const report = validate(`<html><head>
<script type="application/ld+json">{"@context": "https://schema.org", "@type": "BlogPosting", "headline": "Hi"}</script>
<script type='application/ld+json'>{"@type": oops}</script>
</head><body></body></html>
`);
    expect(report.types).toEqual(["BlogPosting"]);
    expect(Arr.map(report.blocks, (block) => [block.index, block.status])).toEqual([
      [1, "ok"],
      [2, "invalid_json"],
    ]);
  });

  it("returns no blocks for HTML without JSON-LD", () => {
    expect(validate("<html><body><p>Hi</p></body></html>")).toEqual({
      blocks: [],
      types: [],
      issueCount: 0,
    });
  });
});

describe("validateBounded", () => {
  it.effect("returns the report of validate within the time budget", () =>
    Effect.gen(function* () {
      expect(yield* validateBounded(productHtml)).toEqual(validate(productHtml));
    }),
  );

  it.effect("stops a validation that runs over the time budget", () =>
    Effect.gen(function* () {
      expect(yield* Effect.flip(validateBounded(productHtml, 0))).toEqual(new ToolTimeout());
    }),
  );
});

describe("fetchHtml", () => {
  it.effect("reads the page through the fetcher", () =>
    Effect.gen(function* () {
      const target = yield* parseTarget("https://example.com/product");
      const result = yield* fetchHtml(target);
      expect(result.url).toBe("https://example.com/product");
      expect(validate(result.html).types).toEqual(["Product"]);
    }).pipe(Effect.provide(stub.layer)),
  );

  it.effect(
    "accepts a page without a content type and keeps the target URL without a final URL",
    () =>
      Effect.gen(function* () {
        const target = yield* parseTarget("https://example.com/plain");
        expect((yield* fetchHtml(target)).url).toBe("https://example.com/plain");
      }).pipe(Effect.provide(stub.layer)),
  );

  it.effect("returns the URL after redirects", () =>
    Effect.gen(function* () {
      const target = yield* parseTarget("https://example.com/moved");
      expect((yield* fetchHtml(target)).url).toBe("https://www.example.com/product");
    }).pipe(Effect.provide(stub.layer)),
  );

  it.effect("waits for a slow page inside the deadline of 25 seconds", () =>
    Effect.gen(function* () {
      const target = yield* parseTarget("https://example.com/slow");
      const fiber = yield* Effect.forkChild(fetchHtml(target));
      yield* TestClock.adjust("21 seconds");
      expect((yield* Fiber.join(fiber)).html).toBe(productHtml);
    }).pipe(Effect.provide(stub.layer)),
  );

  it.effect("classifies errors", () =>
    Effect.gen(function* () {
      const cases = [
        ["https://example.com/missing", new UnexpectedStatus({ status: 404 })],
        ["https://example.com/feed", new NotHtml()],
        ["down.example", new Unreachable()],
      ] as const;
      for (const [input, error] of cases) {
        const target = yield* parseTarget(input);
        expect(yield* Effect.flip(fetchHtml(target))).toEqual(error);
      }
    }).pipe(Effect.provide(stub.layer)),
  );
});

describe("validateFetchedPage and validatePastedInput", () => {
  it.effect("fetch mode spends the fetch quota and validates the page", () =>
    Effect.gen(function* () {
      const result = yield* validateFetchedPage({ caller, url: "https://example.com/product" });
      expect(result.url).toBe("https://example.com/product");
      expect(result.report.types).toEqual(["Product"]);
    }).pipe(Effect.provide(Layer.merge(stub.layer, memoryToolQuota))),
  );

  it.effect("paste mode refuses empty and oversized input", () =>
    Effect.gen(function* () {
      expect(yield* Effect.flip(validatePastedInput({ caller, body: "  " }))).toEqual(
        new EmptyInput(),
      );
      expect(
        yield* Effect.flip(
          validatePastedInput({ caller, body: Str.repeat("a", maxPasteBytes + 1) }),
        ),
      ).toEqual(new InputTooLarge({ maxBytes: maxPasteBytes }));
      const result = yield* validatePastedInput({ caller, body: productHtml });
      expect(result).toEqual({ url: null, report: validate(productHtml) });
    }).pipe(Effect.provide(memoryToolQuota)),
  );
});
