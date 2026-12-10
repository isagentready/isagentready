import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { checkAgentTaskAccess } from "../../../src/checkers/agent-protocols/agent-task-access.ts";
import type { DocsPage } from "../../../src/checkers/agent-protocols/module.ts";
import {
  checkSdkCli,
  isCli,
  probeSdkCliSources,
  sdkCli,
} from "../../../src/checkers/agent-protocols/sdk-cli.ts";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import type { JsonResponse, TextResult } from "../../../src/fetcher.ts";
import { makeStubFetcher, textResult } from "../../support/stub-fetcher.ts";
import { checkpointWith } from "./fixtures.ts";

const base = "https://example.com";

interface Canned {
  readonly text?: Readonly<Record<string, TextResult>>;
  readonly jsonResponse?: Readonly<Record<string, JsonResponse>>;
}

const run = (
  home: string,
  docsPages: ReadonlyArray<DocsPage> = [],
  canned: Canned = {},
  docsUrl: string | null = null,
): Effect.Effect<Checkpoint> =>
  Effect.gen(function* () {
    const builder = yield* sdkCli.probe(base, docsUrl);
    return builder(home, docsPages);
  }).pipe(Effect.provide(makeStubFetcher(canned).layer));

const llms = (body: string): Canned => ({
  text: { "https://example.com/llms.txt": textResult(body) },
});

const docsPage = (html: string): DocsPage => ({
  url: "https://example.com/docs",
  status: 200,
  html,
});

describe("SdkCli (4.28)", () => {
  it.effect("library-manager installation commands do not establish an independent SDK", () =>
    Effect.gen(function* () {
      for (const html of [
        "<code>npm install acme-cli</code><code>npx acme-cli</code>",
        "<code>pip install acme-cli</code><code>uv tool install acme-cli</code>",
        "<code>npm install other-cli</code><code>npx acme-cli</code>",
      ]) {
        const checkpoint = yield* run(html);
        expect(checkpoint.status).toBe("partial");
        expect(checkpoint.reason_code).toBe("sdk_cli_incomplete");
        expect(checkpoint.observed).toMatchObject({ cli: true, sdk: false });
      }

      const both = yield* run(
        '<a href="https://npmjs.com/package/acme-sdk">SDK</a><code>npx acme-cli</code>',
      );
      expect(both.status).toBe("pass");
      expect(both.score).toBe(5);
      expect(both.reason_code).toBeNull();
      expect(both.observed).toMatchObject({ cli: true, sdk: true });
      expect(both.recommendation).toBeNull();
      expect(both.code_example).toBeNull();
    }),
  );

  it.effect("a CLI registry link and CLI install command do not also prove an SDK", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(
        '<a href="https://npmjs.com/package/example-cli">CLI</a><code>npm install -g example-cli</code>',
      );
      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.observed).toMatchObject({ cli: true, sdk: false });

      const both = yield* run(
        '<a href="https://npmjs.com/package/example-sdk">SDK</a><code>npm install -g example-cli</code>',
      );
      expect(both.status).toBe("pass");
      expect(both.observed).toMatchObject({ cli: true, sdk: true });
    }),
  );

  it("SDK publication and CLI mentions cannot prove task access", () => {
    const sources = { llmsTxt: "- [CLI](https://example.com/cli)", aiCatalog: null };
    const checkpoint = checkSdkCli(
      '<a href="https://npmjs.com/package/example">SDK</a>',
      [],
      sources,
    );

    expect(checkpoint.status).toBe("partial");
    expect(checkpoint.observed).toMatchObject({ sdk: true, cli_mentioned: true, cli: false });
    expect(checkAgentTaskAccess(["api"], null, checkpoint).status).toBe("partial");

    const both = checkSdkCli(
      '<a href="https://npmjs.com/package/example-sdk">SDK</a><code>npm install example-sdk</code><code>npx example-cli</code>',
      [],
      null,
    );
    expect(both.status).toBe("pass");
    expect(both.observed).toMatchObject({ sdk: true, cli: true, cli_verified: false });
    expect(checkAgentTaskAccess(["api"], null, both).status).toBe("partial");
  });

  it.effect("SDK registry evidence alone is partial", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run('<a href="https://www.npmjs.com/package/@example/sdk">SDK</a>');

      expect(checkpoint.id).toBe("4.28");
      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.score).toBe(3);
      expect(checkpoint.max_score).toBe(5);
      expect(checkpoint.observed).toMatchObject({ registries: ["npm"], cli: false, sdk: true });
    }),
  );

  it.effect("an npmx.dev package link counts as an npm registry link", () =>
    Effect.gen(function* () {
      for (const href of [
        "https://npmx.dev/package/example-sdk",
        "https://npmx.dev/package/@example/sdk",
        "https://www.npmx.dev/package/@example/sdk",
        "https://npmx.dev/package/%40example/sdk",
        "https://npmx.dev:443/package/example-sdk",
      ]) {
        const checkpoint = yield* run(`<a href="${href}">SDK</a>`);
        expect(checkpoint.status).toBe("partial");
        expect(checkpoint.score).toBe(3);
        expect(checkpoint.observed).toMatchObject({ registries: ["npm"], sdk: true });
      }
    }),
  );

  it.effect("an npmx.dev page that is not a package page is not a registry link", () =>
    Effect.gen(function* () {
      for (const href of [
        "https://npmx.dev/",
        "https://npmx.dev/search?q=example-sdk",
        "https://example.com/npmx.dev/package/example-sdk",
        "https://npmx.dev/package/",
        "https://npmx.dev/package/@example",
        "https://npmx.dev/package/@example/",
        "https://npmx.dev/package/%40example",
        "https://npmx.dev/package/%40example/",
        "https://npmx.dev/package/.",
        "https://npmx.dev/package/..",
      ]) {
        const checkpoint = yield* run(`<a href="${href}">SDK</a>`);
        expect(checkpoint.status).toBe("fail");
        expect(checkpoint.observed).toMatchObject({ registries: [], sdk: false });
      }
    }),
  );

  it.effect("an npmx.dev link without a package name does not prove an SDK next to a CLI", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(
        '<a href="https://npmx.dev/package/">SDK</a><code>npx example-cli</code>',
      );
      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.observed).toMatchObject({ cli: true, sdk: false });
    }),
  );

  it.effect("an SDK registry link with white space around the href proves an SDK", () =>
    Effect.gen(function* () {
      for (const href of [
        " https://www.npmjs.com/package/example-sdk",
        "\nhttps://pypi.org/project/example-sdk/ ",
      ]) {
        const checkpoint = yield* run(`<a href="${href}">SDK</a><code>npx example-cli</code>`);
        expect(checkpoint.status, href).toBe("pass");
        expect(checkpoint.observed, href).toMatchObject({ cli: true, sdk: true });
      }
    }),
  );

  it.effect("a registry URL in an attribute other than href is no registry link", () =>
    Effect.gen(function* () {
      for (const attribute of ["data-href", "data-x-href", ":href"]) {
        const checkpoint = yield* run(
          `<a href="/docs" ${attribute}="https://www.npmjs.com/package/example-sdk">Docs</a>`,
        );
        expect(checkpoint.status, attribute).toBe("fail");
        expect(checkpoint.observed, attribute).toMatchObject({ registries: [], sdk: false });
      }
    }),
  );

  it.effect("an SVG xlink:href link to Homebrew counts as a CLI registry link", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(
        '<svg><a xlink:href="https://formulae.brew.sh/formula/jq"><text>Install jq</text></a></svg>',
      );
      expect(checkpoint.observed).toMatchObject({ registries: ["homebrew"], cli: true });
    }),
  );

  it.effect("an href inside the value of another attribute is no registry link", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(
        `<a data-href="example href='https://www.npmjs.com/package/example-sdk'">Docs</a>`,
      );
      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.observed).toMatchObject({ registries: [], sdk: false });
    }),
  );

  it.effect("a no-break space before an SDK href is no SDK link", () =>
    Effect.gen(function* () {
      // The URL parser keeps U+00A0, so the link resolves on the site itself.
      const checkpoint = yield* run(
        '<a href="&nbsp;https://www.npmjs.com/package/example-sdk">SDK</a><code>npx example-cli</code>',
      );
      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.observed).toMatchObject({ cli: true, sdk: false });
    }),
  );

  it.effect("CLI installation docs alone are partial", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run("<p>Home</p>", [
        docsPage("<pre><code>brew install example-cli</code></pre>"),
      ]);

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.observed).toMatchObject({
        cli: true,
        install_commands: ["brew install example-cli"],
      });
      expect(checkpoint.details_bindings).toEqual({
        registries: "",
        install_commands: "brew install example-cli",
        sources: "",
        cli: "true",
      });
    }),
  );

  it.effect("is partial when only llms.txt names a CLI", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(
        "<p>Home</p>",
        [],
        llms("# Example\n- [CLI](https://example.com/cli): the example CLI\n"),
      );

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.score).toBe(3);
      expect(checkpoint.reason_code).toBe("sdk_cli_mentioned_only");
      expect(checkpoint.observed).toMatchObject({
        cli: false,
        cli_mentioned: true,
        sdk_mentioned: false,
        sources: ["llms_txt"],
      });
    }),
  );

  it.effect("an SDK link entry in llms.txt is an SDK mention", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(
        "<p>Home</p>",
        [],
        llms("# Example\n- [Python SDKs](https://example.com/sdk)\n"),
      );

      expect(checkpoint.reason_code).toBe("sdk_cli_mentioned_only");
      expect(checkpoint.observed).toMatchObject({ cli_mentioned: false, sdk_mentioned: true });
    }),
  );

  it.effect("an SDK install command in llms.txt code is unclassified publication", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run("<p>Home</p>", [], llms("Run `pip install example`.\n"));

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.reason_code).toBe("sdk_cli_publication_unclassified");
      expect(checkpoint.observed).toMatchObject({
        install_commands: ["pip install example"],
        sdk_mentioned: true,
      });
    }),
  );

  it.effect("ignores an llms.txt that is an HTML page", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run(
        "<p>Home</p>",
        [],
        llms("<!doctype html><a>[CLI](https://example.com/cli)</a>"),
      );

      expect(checkpoint.status).toBe("fail");
    }),
  );

  describe("llms.txt on a docs host", () => {
    const docsHosts: Canned = {
      text: {
        "https://docs.example.com/llms.txt": textResult(
          "# Docs\n- [Example CLI](https://docs.example.com/cli.md): the CLI\n",
        ),
        "https://docs.other.example/llms.txt": textResult(
          "# Docs\n- [Example CLI](https://docs.other.example/cli.md): the CLI\n",
        ),
      },
    };

    it.effect("reads llms.txt on the docs host of the same site", () =>
      Effect.gen(function* () {
        const checkpoint = yield* run(
          "<p>Home</p>",
          [],
          docsHosts,
          "https://docs.example.com/development",
        );

        expect(checkpoint.status).toBe("partial");
        expect(checkpoint.observed).toMatchObject({
          cli: false,
          cli_mentioned: true,
          sources: ["llms_txt"],
        });
      }),
    );

    it.effect("reads no llms.txt on a docs host of another site", () =>
      Effect.gen(function* () {
        const checkpoint = yield* run("<p>Home</p>", [], docsHosts, "https://docs.other.example/");

        expect(checkpoint.status).toBe("fail");
      }),
    );

    it.effect("joins llms.txt of both origins and keeps a non-default port", () =>
      Effect.gen(function* () {
        const stub = makeStubFetcher({
          text: {
            "https://example.com/llms.txt": textResult("# Home\n"),
            "https://docs.example.com:8443/llms.txt": textResult("# Docs\n"),
          },
        });
        const sources = yield* probeSdkCliSources(base, "https://docs.example.com:8443/x").pipe(
          Effect.provide(stub.layer),
        );

        expect(sources.llmsTxt).toBe("# Home\n\n\n# Docs\n");
      }),
    );
  });

  it.effect("reads a CLI entry from the AI Catalog", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run("<p>Home</p>", [], {
        jsonResponse: {
          "https://example.com/.well-known/ai-catalog.json": {
            status: 200,
            headers: { "content-type": "application/json" },
            final_url: "https://example.com/.well-known/ai-catalog.json",
            body: {
              specVersion: "1.0",
              entries: [
                { identifier: "urn:air:example:cli", type: "application/x-cli", url: "/cli" },
              ],
            },
          },
        },
      });

      expect(checkpoint.status).toBe("partial");
      expect(checkpoint.observed).toMatchObject({
        sources: ["ai_catalog"],
        cli: false,
        cli_mentioned: true,
      });
    }),
  );

  it.effect("ignores an AI Catalog from another origin", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run("<p>Home</p>", [], {
        jsonResponse: {
          "https://example.com/.well-known/ai-catalog.json": {
            status: 200,
            headers: {},
            final_url: "https://other.example/.well-known/ai-catalog.json",
            body: { entries: [{ name: "Example SDK" }] },
          },
        },
      });

      expect(checkpoint.status).toBe("fail");
    }),
  );

  it("takes the first catalog entry with a CLI or SDK word", () => {
    const checkpoint = checkSdkCli("<p>Home</p>", [], {
      llmsTxt: null,
      aiCatalog: {
        entries: ["text", { name: "Plain" }, { description: "Our SDK" }, { name: "A CLI" }],
      },
    });

    expect(checkpoint.observed).toMatchObject({ sdk_mentioned: true, cli_mentioned: false });
  });

  it.effect("fails without registry links, install snippets or entries", () =>
    Effect.gen(function* () {
      const checkpoint = yield* run("<p>We sell shoes. Read more about npm history.</p>");

      expect(checkpoint.status).toBe("fail");
      expect(checkpoint.score).toBe(0);
      expect(checkpoint.max_score).toBe(5);
      expect(checkpoint.reason_code).toBe("sdk_cli_missing");
      expect(checkpoint.details).toBe(
        "No package registry link, install command or SDK or CLI entry was found.",
      );
    }),
  );

  it("isCli reads the CLI flag from a checkpoint", () => {
    expect(isCli(checkpointWith({ id: "4.28", observed: { cli: true } }))).toBe(true);
    expect(isCli(checkpointWith({ id: "4.28", observed: { cli: false } }))).toBe(false);
    expect(isCli(checkpointWith({ id: "4.28", status: "fail" }))).toBe(false);
    expect(isCli(checkpointWith({ id: "4.20", observed: { cli: true } }))).toBe(false);
    expect(isCli(null)).toBe(false);
  });

  it("the builder without sources reads only the pages", () => {
    const checkpoint = sdkCli.withoutSources("<code>npx acme</code>", []);

    expect(checkpoint.observed).toMatchObject({ cli: true, sources: [] });
  });

  it("keeps at most three install commands, CLI commands first", () => {
    const checkpoint = checkSdkCli(
      "<code>pip install a</code><code>npx b</code><code>npm i c</code><code>npx d</code><code>npx b</code>",
      [],
      null,
    );

    expect(checkpoint.observed).toMatchObject({
      install_commands: ["npx b", "npx d", "pip install a"],
    });
  });

  it("detects Homebrew links as a CLI and other registries", () => {
    const checkpoint = checkSdkCli(
      '<a href=" https://formulae.brew.sh/formula/x ">brew</a><a href="https://pypi.org/project/x">x</a><a href="https://crates.io/crates/x">x</a><a href="https://github.com/acme/homebrew-tap">tap</a>',
      [],
      null,
    );

    expect(checkpoint.observed).toMatchObject({
      registries: ["homebrew", "pypi", "crates"],
      cli: true,
      sdk: false,
    });
  });

  describe("prose false positives", () => {
    it.effect("ignores Go and npm words in prose outside code elements", () =>
      Effect.gen(function* () {
        const checkpoint = yield* run(
          "<p>Ready to go get started? Go install it today. Run npm install example.</p>",
        );

        expect(checkpoint.status).toBe("fail");
        expect(checkpoint.observed).toMatchObject({ install_commands: [], cli: false });
      }),
    );

    it.effect("a Go command in code needs a module path", () =>
      Effect.gen(function* () {
        expect((yield* run("<code>go get started</code>")).status).toBe("fail");

        const checkpoint = yield* run(
          "<pre><code>go install github.com/example/tool@latest</code></pre>",
        );
        expect(checkpoint.status).toBe("partial");
        expect(checkpoint.observed).toMatchObject({
          cli: true,
          install_commands: ["go install github.com/example/tool@latest"],
        });
      }),
    );

    it.effect("a bare CLI word in llms.txt prose is no evidence", () =>
      Effect.gen(function* () {
        const checkpoint = yield* run(
          "<p>Home</p>",
          [],
          llms("# Example\nWe have no CLI yet. An SDK is on the roadmap.\n"),
        );

        expect(checkpoint.status).toBe("fail");
        expect(checkpoint.reason_code).toBe("sdk_cli_missing");
        expect(checkpoint.observed).toMatchObject({ cli: false });
      }),
    );

    it.effect("an install command in llms.txt code marks the documented CLI", () =>
      Effect.gen(function* () {
        const checkpoint = yield* run(
          "<p>Home</p>",
          [],
          llms("# Example\nInstall with `brew install example-cli`.\n"),
        );

        expect(checkpoint.status).toBe("partial");
        expect(checkpoint.observed).toMatchObject({ cli: true, sources: ["llms_txt"] });
      }),
    );
  });

  describe("scoring edges", () => {
    it.effect("reads no source without the fetcher operations", () =>
      Effect.gen(function* () {
        const stub = makeStubFetcher({
          text: { "https://example.com/llms.txt": textResult("- [CLI](https://example.com/cli)") },
          unsupported: ["fetchTextSameOrigin", "fetchJsonResponse"],
        });
        const sources = yield* probeSdkCliSources(base, null).pipe(Effect.provide(stub.layer));

        expect(sources).toEqual({ llmsTxt: null, aiCatalog: null });
        expect(stub.calls).toEqual([]);
      }),
    );

    it("reads only text fields of an AI Catalog entry", () => {
      const checkpoint = checkSdkCli("<p>Home</p>", [], {
        llmsTxt: null,
        aiCatalog: { entries: [{ name: ["CLI"], type: 5 }] },
      });

      expect(checkpoint.status).toBe("fail");
    });

    it("collapses white space in code before it reads a command", () => {
      const checkpoint = checkSdkCli("<code>npm   install\n  -g   foo</code>", [], null);

      expect(checkpoint.observed).toMatchObject({
        cli: true,
        install_commands: ["npm install -g foo"],
      });
    });
  });
});
