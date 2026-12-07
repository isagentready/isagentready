import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import * as Result from "effect/Result";
import { build } from "esbuild";
import { chromium } from "playwright";
import { emailKey } from "../src/EmailAddress.ts";

/**
 * The key must be the same in Node, in Workers (workerd) and in a browser
 * (Chromium). Each runtime has its own URL parser for the IDNA step.
 */
const CASES = [
  " Owner@Example.NL ",
  "ÉLISE@example.nl",
  "ÉLISE@example.nl",
  "ΟΔΟΣ@example.gr",
  "İstanbul@example.com",
  "straße@example.de",
  "info@Bücher.example",
  "info@xn--bcher-kva.example",
  "info@ⓔxample.com",
  "info@example.com.",
  "first.last+news@example.com",
  "a@127.1",
  "a@[127.0.0.1]",
  "a@exa_mple.com",
  "a@xn--a.example",
  "a@faß.de",
];

const keyText = (input: string): string =>
  Result.getOrElse(emailKey(input), (error) => `!${error.reason}`);

/** The library as one script that defines `EmailAddress`. */
const bundle = async (): Promise<string> => {
  const output = await build({
    entryPoints: [join(import.meta.dirname, "../src/EmailAddress.ts")],
    bundle: true,
    format: "iife",
    globalName: "EmailAddress",
    platform: "neutral",
    write: false,
  });
  return output.outputFiles[0]?.text ?? "";
};

/** The same mapping as `keyText`, as source text for the other runtimes. */
const RUN = `CASES.map((input) => { const r = EmailAddress.emailKey(input);
  return r._tag === "Success" ? r.success : "!" + r.failure.reason; })`;

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        resolve(typeof address === "object" && address !== null ? address.port : 0),
      );
    });
  });

describe("emailKey in each runtime", () => {
  const expected = CASES.map(keyText);

  it("gives the same keys in Chromium", { timeout: 120_000 }, async () => {
    const code = await bundle();
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await page.addScriptTag({ content: `${code}\nwindow.CASES = ${JSON.stringify(CASES)};` });
    const keys = await page.evaluate(`(() => { const CASES = window.CASES; return ${RUN}; })()`);
    await browser.close();
    expect(keys).toEqual(expected);
  });

  it("gives the same keys in workerd", { timeout: 120_000 }, async () => {
    const code = await bundle();
    const dir = await mkdtemp(join(tmpdir(), "email-address-workerd-"));
    const port = await freePort();
    await writeFile(
      join(dir, "worker.mjs"),
      `${code}\nconst CASES = ${JSON.stringify(CASES)};\nexport default { fetch() { return Response.json(${RUN}); } };\n`,
    );
    // The compatibility date of the stack (alchemy default at the time of writing).
    await writeFile(
      join(dir, "config.capnp"),
      `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "main", worker = .worker)],
  sockets = [(name = "http", address = "127.0.0.1:${port}", http = (), service = "main")],
);
const worker :Workerd.Worker = (
  modules = [(name = "worker.mjs", esModule = embed "worker.mjs")],
  compatibilityDate = "2026-08-31",
);
`,
    );
    const workerd = spawn(
      join(import.meta.dirname, "../node_modules/.bin/workerd"),
      ["serve", "config.capnp"],
      {
        cwd: dir,
        stdio: "ignore",
      },
    );
    let keys: unknown = null;
    for (let attempt = 0; attempt < 100 && keys === null; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      keys = await fetch(`http://127.0.0.1:${port}/`)
        .then((response) => response.json())
        .catch(() => null);
    }
    workerd.kill();
    await rm(dir, { recursive: true, force: true });
    expect(keys).toEqual(expected);
  });
});
