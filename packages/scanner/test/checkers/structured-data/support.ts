/** Shared helpers for the structured data checker tests. */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { CategoryResult, Checkpoint } from "../../../src/checkpoint.ts";
import { checkStructuredData } from "../../../src/checkers/structured-data.ts";
import type { FetcherShape } from "../../../src/fetcher.ts";
import type { JsonValue } from "../../../src/json.ts";
import { interpolate } from "../../../src/messages.ts";
import { buildTextTree } from "../../../src/checkers/structured-data/text-tree.ts";
import { type HtmlElement, parseDocument } from "../../../src/html/parser.ts";

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

/** `Jason.encode!/1` of a test value. */
export const json = (value: JsonValue): string => Effect.runSync(encodeJson(value));

/** One `application/ld+json` script per block. */
const ldScripts = (blocks: ReadonlyArray<JsonValue>): string =>
  Arr.join(
    Arr.map(blocks, (block) => `<script type="application/ld+json">${json(block)}</script>`),
    "\n",
  );

/** `html_with_json_ld/2` of the Elixir checker test. */
export const htmlWithJsonLd = (
  blocks: ReadonlyArray<JsonValue>,
  body = "<p>Hello</p>",
): string => `<!DOCTYPE html>
<html>
<head>
${ldScripts(blocks)}
</head>
<body>${body}</body>
</html>
`;

/** `page/2` of the Elixir applicability test. */
export const pageHtml = (
  entities: ReadonlyArray<JsonValue>,
  body = "<main><h1>Page</h1><p>Page copy.</p></main>",
): string => `<!doctype html><html><head>${ldScripts(entities)}</head><body>${body}</body></html>`;

/** `schema/2` of the Elixir applicability test. */
export const schema = (
  type: string,
  fields: Readonly<Record<string, JsonValue>>,
): Readonly<Record<string, JsonValue>> => ({
  "@context": "https://schema.org",
  "@type": type,
  ...fields,
});

/** `StructuredDataChecker.check/3` (no fetcher) or `check/4` with `fetcher:`. */
export const check = (url: string, html: string, fetcher?: FetcherShape): CategoryResult =>
  Effect.runSync(checkStructuredData({ url, finalUrl: url, html }, fetcher));

/** The checkpoint with an id, or `undefined`. */
export const checkpointOf = (result: CategoryResult, id: string): Checkpoint | undefined => {
  const found = Arr.findFirst(result.checkpoints, (item) => item.id === id);
  return found._tag === "Some" ? found.value : undefined;
};

const missingCheckpoint = (id: string): Checkpoint => ({
  id: `missing ${id}`,
  name: "",
  status: "skip",
  score: -1,
  max_score: -1,
  details: "",
});

/** The checkpoint with an id. A missing checkpoint has the id `missing <id>`, so the test fails. */
export const checkpoint = (
  url: string,
  html: string,
  id: string,
  fetcher?: FetcherShape,
): Checkpoint => checkpointOf(check(url, html, fetcher), id) ?? missingCheckpoint(id);

/** `resolve_details/1`: the details text with its bindings. */
export const details = (value: Checkpoint): string =>
  interpolate(value.details, value.details_bindings ?? {});

/** The elements of a page in document order, as the checker gives them to 2.9. */
export const elementsOf = (html: string): ReadonlyArray<HtmlElement> =>
  buildTextTree(parseDocument(html)).elements;
