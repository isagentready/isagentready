import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { CodeBlock } from "../src/atoms/code-block.tsx";
import { CopyButton } from "../src/atoms/copy-button.tsx";
import { CommandBlock } from "../src/features/command-block.tsx";
import {
  DevToolsCard,
  SkillInstallCard,
  type Platform,
} from "../src/features/platform-install.tsx";
import { ShareButtons } from "../src/features/share-buttons.tsx";
import { installTabSelectedDetail, snippetCopiedDetail } from "../src/lib/usage-events.ts";

type Dataset = Readonly<Record<string, string | undefined>>;

/** A fake element: its own dataset and, optionally, an install row around it. */
const element = (dataset: Dataset, row?: string) => ({
  dataset,
  closest: (selector: string) =>
    selector === "[data-install-row]" && row !== undefined
      ? { dataset: { installRow: row } }
      : null,
});

describe("usage events", () => {
  it("reports a copy with the snippet id and the install row, never the copied text", () => {
    expect(
      snippetCopiedDetail(element({ copySnippet: "codex", copyText: "secret" }, "fix")),
    ).toEqual({ snippet: "codex", row: "fix" });
    expect(snippetCopiedDetail(element({ copySnippet: "code-json" }))).toEqual({
      snippet: "code-json",
      row: undefined,
    });
  });

  it("reports nothing for a button without an id or with free text as the id", () => {
    expect(snippetCopiedDetail(element({ copyText: "token" }))).toBeNull();
    expect(snippetCopiedDetail(element({ copySnippet: "npx scan example.com" }))).toBeNull();
    // A dot never passes, so a host name or an IPv4 address cannot be an id.
    for (const value of ["example.test", "192.168.0.1", "isagentready.com"]) {
      expect(snippetCopiedDetail(element({ copySnippet: value }))).toBeNull();
    }
    expect(
      snippetCopiedDetail(element({ copySnippet: "cli-install", copyText: "x" }, "deploy")),
    ).toEqual({
      snippet: "cli-install",
      row: undefined,
    });
  });

  it("reports only the ids of the known list, so a slug that no component uses never passes", () => {
    for (const value of ["localhost", "claude-code", "code-rust", "probe-step-6", "admin"]) {
      expect(snippetCopiedDetail(element({ copySnippet: value }))).toBeNull();
      expect(installTabSelectedDetail(element({}, "scan"), value)).toBeNull();
    }
  });

  it("reports a tab choice only inside a scan or fix row", () => {
    expect(installTabSelectedDetail(element({}, "scan"), "claude")).toEqual({
      tool: "claude",
      row: "scan",
    });
    expect(installTabSelectedDetail(element({}), "claude")).toBeNull();
    expect(installTabSelectedDetail(element({}, "fix"), "Claude Code")).toBeNull();
  });

  it("gives the shared copy components a fixed snippet id", () => {
    expect(renderToStaticMarkup(<CodeBlock code="{}" language="json" />)).toContain(
      'data-copy-snippet="code-json"',
    );
    expect(renderToStaticMarkup(<CodeBlock code="x" snippet="ci-workflow" />)).toContain(
      'data-copy-snippet="ci-workflow"',
    );
    expect(renderToStaticMarkup(<CommandBlock command="npm i" />)).toContain(
      'data-copy-snippet="command"',
    );
    expect(
      renderToStaticMarkup(<ShareButtons url="https://isagentready.com/en/scan/x" title="t" />),
    ).toContain('data-copy-snippet="share-link"');
  });

  it("leaves a copy button without an id silent, for private text", () => {
    expect(renderToStaticMarkup(<CopyButton text="token" />)).not.toContain("data-copy-snippet");
  });

  it("marks each install card row and names each copy button after its tool", () => {
    const scan: ReadonlyArray<Platform> = [
      { id: "docker", label: "Docker", command: "docker run x" },
    ];
    const fix: ReadonlyArray<Platform> = [
      { id: "codex", label: "Codex", command: "codex skills add x" },
    ];
    for (const variant of ["hero", "compact"] as const) {
      const html = renderToStaticMarkup(
        <DevToolsCard variant={variant} mcpPlatforms={scan} skillPlatforms={fix} />,
      );
      expect(html).toMatch(/data-install-row="scan"[\s\S]*data-copy-snippet="docker"/);
      expect(html).toMatch(/data-install-row="fix"[\s\S]*data-copy-snippet="codex"/);
    }
    for (const variant of ["hero", "inline"] as const) {
      const html = renderToStaticMarkup(<SkillInstallCard variant={variant} platforms={fix} />);
      expect(html).toContain('data-install-row="fix"');
      expect(html).toContain('data-copy-snippet="codex"');
    }
  });
});
