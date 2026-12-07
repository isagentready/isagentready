/**
 * Port of `test/support/agent_protocol_case.ex`: the stub fetcher of the
 * agent protocol tests. `MockFetcher` of the Elixir suite has `fetch_json`,
 * `fetch_text`, `fetch_text_same_origin` and `check_endpoint` only, so the
 * other operations are unsupported unless a test gives answers for them.
 */
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { FetcherOperation } from "../../../src/fetcher.ts";
import { makeStubFetcher } from "../../support/stub-fetcher.ts";

export const url = "https://example.com/some/page";
export const baseUrl = "https://example.com";
export const headers = { "content-type": "text/html" };
export const emptyHtml = "<html><head></head><body><p>Hello</p></body></html>";

type StubConfig = Parameters<typeof makeStubFetcher>[0];

const mockUnsupported: ReadonlyArray<FetcherOperation> = [
  "fetchPage",
  "fetchPageSameOrigin",
  "fetchPageSameSite",
  "fetchJsonResponse",
  "fetchMarkdown",
  "fetchCorsProbe",
  "postJson",
];

/** The `MockFetcher` of the Elixir suite with canned answers. */
export const mockFetcher = (config: StubConfig = {}): ReturnType<typeof makeStubFetcher> =>
  makeStubFetcher({ unsupported: mockUnsupported, ...config });

const encodeJsonResult = Schema.encodeUnknownResult(Schema.fromJsonString(Schema.Json));

/** `Jason.encode!/1` for a test body. A test value always encodes. */
export const encodeJson = (value: Schema.Json): string =>
  Result.getOrElse(encodeJsonResult(value), () => "");
