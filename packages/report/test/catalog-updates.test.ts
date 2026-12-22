/**
 * The overlay of the parity reference (`support/catalog-updates.ts`) changes
 * a text only inside its own checkpoint, and only one time.
 */
import { describe, expect, it } from "@effect/vitest";
import { withCatalogUpdates } from "./support/catalog-updates.ts";

const serveJson = "Serve the file as application/json with HTTP 200.";
const serveCatalog =
  "Serve the file with HTTP 200 as application/ai-catalog+json. Also answer a request with Accept: application/json.";
const jwks = "Publish the public key as a JWKS in the signatures directory.";
const jwksCurrent = `${jwks} Serve it as application/http-message-signatures-directory+json.`;

describe("the catalog overlay of the parity reference", () => {
  it("changes a text inside its checkpoint", () => {
    expect(withCatalogUpdates({ checkpoint_id: "ia.ai-catalog", action: serveJson })).toEqual({
      checkpoint_id: "ia.ai-catalog",
      action: serveCatalog,
    });
  });

  it("keeps the same text in another checkpoint, also inside a changed checkpoint", () => {
    const nested = {
      id: "4.21",
      action: serveJson,
      related: [{ id: "4.3", action: serveJson }],
    };
    expect(withCatalogUpdates(nested)).toEqual({
      id: "4.21",
      action: serveCatalog,
      related: [{ id: "4.3", action: serveJson }],
    });
  });

  it("changes a text one time when the current text holds the old text", () => {
    const markdown = `# AI Agent Readiness Report\n\n- te.5 Web Bot Auth: fail\n  1. ${jwks}\n`;
    expect(withCatalogUpdates({ markdown })).toEqual({
      markdown: `# AI Agent Readiness Report\n\n- te.5 Web Bot Auth: fail\n  1. ${jwksCurrent}\n`,
    });
    expect(withCatalogUpdates({ id: "te.5", action: `${jwks} More.` })).toEqual({
      id: "te.5",
      action: `${jwksCurrent} More.`,
    });
  });

  it("keeps the inputs of the oracle", () => {
    const input = { checkpoint_id: "ia.ai-catalog", action: serveJson };
    expect(withCatalogUpdates({ input })).toEqual({ input });
  });
});
