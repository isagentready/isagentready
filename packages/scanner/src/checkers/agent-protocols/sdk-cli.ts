/**
 * Port of `AgentProtocols.SdkCli`: checkpoint 4.28, SDKs and CLI.
 *
 * Agents work faster with an official SDK or CLI than with raw HTTP calls.
 * The check reads pages and files that the scan already has or that the
 * fetch cache holds:
 *
 * - links to a package registry (npm through npmjs.com or npmx.dev, PyPI,
 *   crates.io, Homebrew) on the home page and the docs pages of 4.30,
 * - install commands in code elements (`pre`, `code`, `kbd`, `samp`) of those
 *   pages, so prose such as "Ready to go get started?" never counts,
 * - a CLI or SDK link entry or install command in llms.txt, or a CLI or SDK
 *   entry in the AI Catalog. The check also reads llms.txt on the docs host
 *   of 4.30 when that host is on the same site.
 *
 * A CLI signal also feeds 4.29 (agent task access).
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type { Checkpoint, CheckpointStatus } from "../../checkpoint.ts";
import { trim } from "../../elixir.ts";
import { Fetcher } from "../../fetcher.ts";
import { isHtmlDocument } from "../../helpers.ts";
import { parseDocument } from "../../html/parser.ts";
import { find, getAttribute, text } from "../../html/query.ts";
import { isJsonArray, isJsonObject } from "../../json.ts";
import { sameOrigin, sameSite } from "../../origin.ts";
import { asciiSpace } from "../../regex.ts";
import { parseUri, uriToString } from "../../uri.ts";
import { field, isStatusIn } from "./extended-support.ts";
import { scanHrefValues, scanMarkdownCode, scanMarkdownLinkTexts } from "./markup-scan.ts";
import type { DocsPage, JsonObject, Probe, SdkCliBuilder, SdkCliModule } from "./module.ts";
import { limitText } from "../../site-values.ts";

const id = "4.28";
const name = "SDKs and CLI";
const maxScore = 5;
/** The points of each outcome. The decision code reads them here. */
const points = { full: maxScore, partial: 3, none: 0 } as const;
const aiCatalogPath = "/.well-known/ai-catalog.json";
const maxCommands = 3;

// Each pattern is anchored at the start of a trimmed href: linear.
const registries: ReadonlyArray<readonly [string, RegExp]> = [
  // npmx.dev is a second browser of the npm registry, with the same package paths.
  // An npmx.dev link needs a package name, optionally with a scope (`@` or `%40`).
  // An npm name or scope never starts with `.` or `_`, so `.` and `..` do not count.
  [
    "npm",
    /^https?:\/\/(?:(?:www\.)?npmjs\.com\/package\/|(?:www\.)?npmx\.dev(?::443)?\/package\/(?:(?:@|%40)[a-z0-9~-][^/\s?#]*\/)?[a-z0-9~-])/i,
  ],
  ["pypi", /^https?:\/\/pypi\.org\/project\//i],
  ["crates", /^https?:\/\/crates\.io\/crates\//i],
  ["homebrew", /^https?:\/\/(?:formulae\.brew\.sh\/|github\.com\/[^/]+\/homebrew-)/i],
];

// A command needs a package name. A Go command needs a module path such as
// github.com/acme/tool. The text comes from code elements of a page. Each
// match starts at a keyword. `[a-z0-9.-]+\.[a-z]{2,}\/` backtracks once per
// dot, over the letters after that dot, so one start costs time linear in
// its word.
const s = asciiSpace;
const cliCommand = new RegExp(
  `\\b(?:(?:npm (?:install|i) (?:-g|--global)|npx|brew install|cargo install|pipx install|uv tool install)${s}+[@a-z0-9][\\w@/.\\-:]*|go install${s}+[a-z0-9.\\-]+\\.[a-z]{2,}/[\\w@/.\\-]+)`,
  "gi",
);
const sdkCommand = new RegExp(
  `\\b(?:(?:npm (?:install|i)|pnpm add|yarn add|pip install|uv add|poetry add|cargo add|gem install|composer require|dotnet add package)${s}+[@a-z0-9][\\w@/.\\-:]*|go get${s}+[a-z0-9.\\-]+\\.[a-z]{2,}/[\\w@/.\\-]+)`,
  "gi",
);
const codeSelector = "pre, code, kbd, samp";

/** A C0 control or a space: U+0000 to U+0020. */
const isC0OrSpace = (character: string | undefined): boolean =>
  character !== undefined && character <= " ";

/** Strips C0 controls and spaces at both ends, as the URL parser does. */
const stripUrlEdges = (value: string): string => {
  let start = 0;
  let end = value.length;
  while (start < end && isC0OrSpace(value[start])) {
    start += 1;
  }
  while (end > start && isC0OrSpace(value[end - 1])) {
    end -= 1;
  }
  return Str.slice(value, start, end);
};
const spaces = new RegExp(`${s}+`, "g");
const cliWord = /\bCLI\b/;
const sdkWord = /\bSDKs?\b/i;
const catalogCli = /\bcli\b/i;
const catalogSdk = /\bsdk\b/i;

const why =
  "An official SDK or CLI gives agents tested calls, auth handling and clear errors. Agents that find one in the docs or in llms.txt finish tasks with fewer failed requests.";

const references = [{ title: "agentready.org AR-ACT-06", url: "https://www.agentready.org/#act" }];

/** The probe sources: llms.txt and the AI Catalog. `null` stands for the empty map `%{}`. */
export type SdkCliSources = {
  readonly llmsTxt: string | null;
  readonly aiCatalog: JsonObject | null;
} | null;

type MentionKind = "cli" | "sdk";
type Mention = readonly [source: "llms_txt" | "ai_catalog", kind: MentionKind];

// `cliCommand` and `sdkCommand` are global. `matchAll` copies `lastIndex`,
// so both helpers start at 0 and leave 0 behind.
const matches = (pattern: RegExp, value: string): boolean => {
  pattern.lastIndex = 0;
  const found = pattern.test(value);
  pattern.lastIndex = 0;
  return found;
};

/** `Regex.scan(pattern, text) |> List.flatten() |> Enum.map(&String.trim/1)`. */
const commands = (value: string, pattern: RegExp): ReadonlyArray<string> => {
  pattern.lastIndex = 0;
  return Arr.map(
    Array.from(Str.matchAll(value, pattern), (match) => match[0]),
    trim,
  );
};

const codeTexts = (html: string): ReadonlyArray<string> =>
  Arr.filter(
    Arr.map(find(parseDocument(html), codeSelector), (element) =>
      trim(Str.replace(text(element), spaces, " ")),
    ),
    (value) => value !== "",
  );

const registryLinks = (html: string): ReadonlyArray<string> =>
  Arr.flatMap(scanHrefValues(html), (href) =>
    Arr.filterMap(registries, ([registry, pattern]) =>
      pattern.test(trim(href)) ? Result.succeed(registry) : Result.failVoid,
    ),
  );

const isSdkRegistry = (html: string): boolean =>
  Arr.some(find(parseDocument(html), "a[href]"), (link) => {
    // The URL parser strips only C0 controls and spaces around an href. A
    // no-break space stays, and the link then resolves on the site itself.
    const href = stripUrlEdges(getAttribute(link, "href") ?? "");
    return (
      sdkWord.test(text(link)) &&
      Arr.some(registries, ([registry, pattern]) => registry !== "homebrew" && pattern.test(href))
    );
  });

const markdownCode = (sources: SdkCliSources): ReadonlyArray<string> =>
  sources === null || sources.llmsTxt === null ? [] : scanMarkdownCode(sources.llmsTxt);

// Only link texts and code count in llms.txt. Prose such as "we have no CLI" is no evidence.
const llmsMentions = (llmsTxt: string | null): ReadonlyArray<Mention> => {
  if (llmsTxt === null) {
    return [];
  }
  const links = scanMarkdownLinkTexts(llmsTxt);
  const code = scanMarkdownCode(llmsTxt);
  if (Arr.some(links, (link) => cliWord.test(link))) {
    return [["llms_txt", "cli"]];
  }
  if (Arr.some(code, (snippet) => matches(cliCommand, snippet))) {
    return [["llms_txt", "cli"]];
  }
  if (Arr.some(links, (link) => sdkWord.test(link))) {
    return [["llms_txt", "sdk"]];
  }
  return Arr.some(code, (snippet) => matches(sdkCommand, snippet)) ? [["llms_txt", "sdk"]] : [];
};

const catalogMentions = (catalog: JsonObject | null): ReadonlyArray<Mention> => {
  const entries = field(catalog ?? undefined, "entries");
  if (!isJsonArray(entries)) {
    return [];
  }
  return Arr.flatMap(entries, (entry): ReadonlyArray<Mention> => {
    if (!isJsonObject(entry)) {
      return [];
    }
    const words = Arr.join(
      Arr.filterMap(["identifier", "id", "type", "name", "description"], (key) => {
        const value = field(entry, key);
        return typeof value === "string" ? Result.succeed(value) : Result.failVoid;
      }),
      " ",
    );
    if (catalogCli.test(words)) {
      return [["ai_catalog", "cli"]];
    }
    return catalogSdk.test(words) ? [["ai_catalog", "sdk"]] : [];
  }).slice(0, 1);
};

const mentions = (sources: SdkCliSources): ReadonlyArray<Mention> =>
  sources === null ? [] : [...llmsMentions(sources.llmsTxt), ...catalogMentions(sources.aiCatalog)];

interface Observed {
  readonly registries: ReadonlyArray<string>;
  readonly install_commands: ReadonlyArray<string>;
  readonly cli: boolean;
  readonly sdk: boolean;
  readonly cli_mentioned: boolean;
  readonly sdk_mentioned: boolean;
  readonly cli_verified: boolean;
  readonly sources: ReadonlyArray<string>;
}

type MeasuredStatus = Exclude<CheckpointStatus, "skip">;

const details = (status: MeasuredStatus): string => {
  switch (status) {
    case "pass":
      return "Found an SDK publication link and CLI installation instructions: registries %{registries}; install commands %{install_commands}.";
    case "partial":
      return "Found SDK or CLI publication signals; both are not independently documented. No package was installed or executed.";
    case "fail":
      return "No package registry link, install command or SDK or CLI entry was found.";
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
};

const build = (
  status: MeasuredStatus,
  score: number,
  reasonCode: string | null,
  observed: Observed,
): Checkpoint => ({
  id,
  name,
  status,
  score,
  max_score: maxScore,
  reason_code: reasonCode,
  observed: {
    ...observed,
    registries: [...observed.registries],
    install_commands: [...observed.install_commands],
    sources: [...observed.sources],
  },
  evidence: {
    verification_scope: "publication_documentation",
    cli_verified: false,
    packages_executed: false,
    task_success: "unknown",
  },
  details: details(status),
  details_bindings: {
    registries: Arr.join(observed.registries, ", "),
    install_commands: Arr.join(observed.install_commands, "; "),
    sources: Arr.join(observed.sources, ", "),
    cli: String(observed.cli),
  },
  recommendation:
    status === "pass"
      ? null
      : "Publish an SDK and a CLI. Label the SDK registry link and show the CLI install command in your docs. List both in llms.txt.",
  why,
  code_example:
    status === "pass"
      ? null
      : "## Tools\n- [CLI](https://example.com/docs/cli): `npm install -g @example/cli`\n- [SDK](https://www.npmjs.com/package/@example/sdk): `npm install @example/sdk`",
  references,
});

/** `SdkCli.check/3`: 4.28 from the home page, the docs pages and the probe sources. */
export const checkSdkCli = (
  homeHtml: string,
  docsPages: ReadonlyArray<DocsPage>,
  sources: SdkCliSources,
): Checkpoint => {
  const pages = [homeHtml, ...Arr.map(docsPages, (page) => page.html)];
  const texts = [...Arr.flatMap(pages, codeTexts), ...markdownCode(sources)];
  const found = Arr.dedupe(Arr.flatMap(pages, registryLinks));
  const cliCommands = Arr.dedupe(Arr.flatMap(texts, (value) => commands(value, cliCommand)));
  const sdkCommands = Arr.dedupe(Arr.flatMap(texts, (value) => commands(value, sdkCommand)));
  const mentioned = mentions(sources);
  const cli = cliCommands.length > 0 || Arr.contains(found, "homebrew");
  const sdk = Arr.some(pages, isSdkRegistry);

  const observed: Observed = {
    registries: found,
    // Commands are text of the site: each one is bounded.
    install_commands: Arr.map(
      Arr.dedupe([...cliCommands, ...sdkCommands]).slice(0, maxCommands),
      (command) => limitText(command, "name"),
    ),
    cli,
    sdk,
    cli_mentioned: Arr.some(mentioned, ([, kind]) => kind === "cli"),
    sdk_mentioned: Arr.some(mentioned, ([, kind]) => kind === "sdk"),
    cli_verified: false,
    sources: Arr.dedupe(Arr.map(mentioned, ([source]) => source)),
  };

  if (cli && sdk) {
    return build("pass", points.full, null, observed);
  }
  if (cli || sdk) {
    return build("partial", points.partial, "sdk_cli_incomplete", observed);
  }
  if (found.length > 0 || sdkCommands.length > 0) {
    return build("partial", points.partial, "sdk_cli_publication_unclassified", observed);
  }
  return mentioned.length > 0
    ? build("partial", points.partial, "sdk_cli_mentioned_only", observed)
    : build("fail", points.none, "sdk_cli_missing", observed);
};

/** `SdkCli.cli?/1`: a 4.28 checkpoint that found a CLI. */
export const isCli = (checkpoint: Checkpoint | null): boolean =>
  checkpoint?.id === id && field(checkpoint.observed ?? undefined, "cli") === true;

const llmsTxt = (baseUrl: string): Probe<string | null> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    if (!fetcher.supports("fetchTextSameOrigin")) {
      return null;
    }
    const result = yield* Effect.result(fetcher.fetchTextSameOrigin(`${baseUrl}/llms.txt`));
    return Result.isSuccess(result) &&
      result.success.status === 200 &&
      !isHtmlDocument(result.success.body)
      ? result.success.body
      : null;
  });

const aiCatalog = (baseUrl: string): Probe<JsonObject | null> =>
  Effect.gen(function* () {
    const fetcher = yield* Fetcher;
    const url = `${baseUrl}${aiCatalogPath}`;
    if (!fetcher.supports("fetchJsonResponse")) {
      return null;
    }
    const result = yield* Effect.result(fetcher.fetchJsonResponse(url));
    if (Result.isFailure(result)) {
      return null;
    }
    const { status, body, final_url: finalUrl } = result.success;
    return isStatusIn(status, 200, 299) && isJsonObject(body) && sameOrigin(url, finalUrl ?? url)
      ? body
      : null;
  });

/** The origin of a docs URL on another origin of the same site, as a one-element list. */
const docsOrigin = (baseUrl: string, docsUrl: string | null): ReadonlyArray<string> => {
  if (docsUrl === null || !sameSite(baseUrl, docsUrl) || sameOrigin(baseUrl, docsUrl)) {
    return [];
  }
  const uri = parseUri(docsUrl);
  const origin = uriToString({
    scheme: uri.scheme,
    userinfo: undefined,
    host: uri.host,
    port: uri.port,
    path: undefined,
    query: undefined,
    fragment: undefined,
  });
  return origin === undefined ? [] : [origin];
};

/**
 * `SdkCli.probe/3`: reads llms.txt and the AI Catalog through the fetch
 * cache. With a docs URL on another origin of the same site, it also reads
 * llms.txt on that origin.
 */
export const probeSdkCliSources = (
  baseUrl: string,
  docsUrl: string | null,
): Probe<NonNullable<SdkCliSources>> =>
  Effect.gen(function* () {
    const texts = yield* Effect.forEach([baseUrl, ...docsOrigin(baseUrl, docsUrl)], llmsTxt);
    const found = Arr.filter(texts, (value): value is string => value !== null);
    return {
      llmsTxt: found.length > 0 ? Arr.join(found, "\n\n") : null,
      aiCatalog: yield* aiCatalog(baseUrl),
    };
  });

/** The 4.28 module of the composition. */
export const sdkCli: SdkCliModule = {
  probe: (baseUrl, docsUrl) =>
    Effect.map(
      probeSdkCliSources(baseUrl, docsUrl),
      (sources): SdkCliBuilder =>
        (homeHtml, docsPages) =>
          checkSdkCli(homeHtml, docsPages, sources),
    ),
  withoutSources: (homeHtml, docsPages) => checkSdkCli(homeHtml, docsPages, null),
};
