import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { registrations } from "../src/webmcp-registrations.ts";
import { repeat } from "./support/text.ts";
import { cpuNow } from "@isagentready/test-support/cpu-time";
import {
  expectLinearTime,
  heavyTestTimeout,
  scalingTestOptions,
} from "@isagentready/test-support/scaling";

const only = (source: string) => {
  const found = registrations(source);
  expect(found).toHaveLength(1);
  const [registration] = found;
  if (registration === undefined) {
    return expect.unreachable("one registration");
  }
  return registration;
};

describe("registrations (JavaScriptAnalyzer)", () => {
  it("extracts a valid current registration and its security metadata", () => {
    const registration = only(`const registration = document.modelContext.registerTool({
  name: "search-products.v2",
  description: "Search products by keyword",
  inputSchema: {type: "object"},
  annotations: {readOnlyHint: true, untrustedContentHint: true},
  execute: async ({query}, {signal}) => fetch(\`/search?q=\${query}\`, {signal})
}, {exposedTo: ["https://app.example"], signal: controller.signal});
`);
    expect(registration.valid).toBe(true);
    expect(registration.name).toBe("search-products.v2");
    expect(registration.description).toBe("Search products by keyword");
    expect(registration.input_schema).toBe("valid");
    expect(registration.read_only_hint).toBe(true);
    expect(registration.untrusted_content_hint).toBe(true);
    expect(registration.exposed_to).toEqual(["https://app.example"]);
    expect(registration.registration_signal).toBe(true);
  });

  it("reports missing required fields instead of treating a call as valid", () => {
    const registration = only("document.modelContext.registerTool({name: 'search'});");
    expect(registration.valid).toBe(false);
    expect(registration.issues).toEqual(["description", "execute"]);
  });

  it("handles an empty registration without crashing the scan", () => {
    const registration = only("document.modelContext.registerTool();");
    expect(registration.valid).toBe(false);
    expect(registration.issues).toEqual(["static_definition"]);
  });

  it("rejects an input schema that is not an object", () => {
    const registration = only(`document.modelContext.registerTool({
  name: "search",
  description: "Search products",
  inputSchema: "not-an-object",
  execute: async () => ({})
});`);
    expect(registration.valid).toBe(false);
    expect(registration.issues).toContain("input_schema");
  });

  it("rejects primitive schema and execute values", () => {
    const registration = only(`document.modelContext.registerTool({
  name: "search",
  description: "Search products",
  inputSchema: null,
  execute: {}
});`);
    expect(registration.valid).toBe(false);
    expect(registration.issues).toContain("input_schema");
    expect(registration.issues).toContain("execute");
  });

  it("normalizes whitespace around boolean trust annotations", () => {
    const registration = only(`document.modelContext.registerTool({
  name: "search",
  description: "Search products",
  annotations: {
    readOnlyHint:   true,
    untrustedContentHint:   false
  },
  execute: searchProducts
});`);
    expect(registration.valid).toBe(true);
    expect(registration.read_only_hint).toBe(true);
    expect(registration.untrusted_content_hint).toBe(false);
  });

  it("marks an indirect registration as indeterminate when the tool object is hidden", () => {
    const registration = only(`const context = document.modelContext;
context.registerTool(tool, {signal});`);
    expect(registration.valid).toBe(false);
    expect(registration.issues).toEqual(["static_definition"]);
  });

  it("ignores unrelated registerTool methods", () => {
    expect(registrations("registry.registerTool({name: 'other'});")).toEqual([]);
  });

  it("extracts a valid window.toolManager.registerTool registration with naturalLanguageProperties", () => {
    const registration = only(`const registration = window.toolManager.registerTool({
  name: "search-products.v2",
  naturalLanguageProperties: {
    description: "Search products by keyword",
    inputSchema: {type: "object"},
    outputSchema: {type: "object"},
    annotations: {effectHint: "none", outputTrustHint: "trusted"}
  },
  execute: async ({query}, {signal}) => fetch(\`/search?q=\${query}\`, {signal})
}, {exposedToOrigins: ["https://app.example"], signal: controller.signal});
`);
    expect(registration.valid).toBe(true);
    expect(registration.receiver_interface).toBe("window.toolManager");
    expect(registration.name).toBe("search-products.v2");
    expect(registration.description).toBe("Search products by keyword");
    expect(registration.input_schema).toBe("valid");
    expect(registration.output_schema).toBe("valid");
    expect(registration.effect_hint).toBe("none");
    expect(registration.output_trust_hint).toBe("trusted");
    expect(registration.exposed_to).toEqual(["https://app.example"]);
    expect(registration.registration_signal).toBe(true);
  });

  it("extracts the WebMCP README add-todo example under property_or_method", () => {
    const found = registrations(
      `await window.toolManager.registerTool({
  name: "add-todo",
  naturalLanguageProperties: {
    description: "Add a new item to the user's active todo list.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
    outputSchema: {
      type: "object",
      properties: { id: { type: "string" }, text: { type: "string" } },
    },
  },
  async execute({ text }) {
    return await addTodoItem(text);
  }
});`,
      "property_or_method",
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.valid).toBe(true);
    expect(found[0]?.name).toBe("add-todo");
    expect(found[0]?.description).toBe("Add a new item to the user's active todo list.");
    expect(found[0]?.input_schema).toBe("valid");
    expect(found[0]?.output_schema).toBe("valid");
  });

  it("rejects a flat window.toolManager registration without naturalLanguageProperties", () => {
    const registration = only(
      `window.toolManager.registerTool({ name: "search", description: "Search products", execute: f });`,
    );
    expect(registration.valid).toBe(false);
    expect(registration.issues).toEqual(["description", "input_schema", "output_schema"]);
  });

  it("requires both inputSchema and outputSchema inside naturalLanguageProperties", () => {
    const missingInput = only(`window.toolManager.registerTool({
  name: "search",
  naturalLanguageProperties: {
    description: "Search products",
    outputSchema: {type: "object"}
  },
  execute: f
});`);
    expect(missingInput.valid).toBe(false);
    expect(missingInput.issues).toEqual(["input_schema"]);

    const missingOutput = only(`window.toolManager.registerTool({
  name: "search",
  naturalLanguageProperties: {
    description: "Search products",
    inputSchema: {type: "object"}
  },
  execute: f
});`);
    expect(missingOutput.valid).toBe(false);
    expect(missingOutput.issues).toEqual(["output_schema"]);
  });

  it("strips leading comments inside naturalLanguageProperties and annotations", () => {
    const found = registrations(
      `window.toolManager.registerTool({
  name: "search",
  naturalLanguageProperties: {
    // agent-facing description
    description: "Search products",
    inputSchema: {type: "object"},
    outputSchema: {type: "object"},
    annotations: {
      // side-effect hint
      effectHint: "none",
      // output trust hint
      outputTrustHint: "trusted"
    }
  },
  execute: f
});`,
      "property_or_method",
    );
    expect(found).toHaveLength(1);
    expect(found[0]?.valid).toBe(true);
    expect(found[0]?.description).toBe("Search products");
    expect(found[0]?.effect_hint).toBe("none");
    expect(found[0]?.output_trust_hint).toBe("trusted");
  });

  it("does not treat outputTrustHint unknown as an explicit trust annotation", () => {
    const registration = only(`window.toolManager.registerTool({
  name: "search",
  naturalLanguageProperties: {
    description: "Search products",
    inputSchema: {type: "object"},
    outputSchema: {type: "object"},
    annotations: {effectHint: "none", outputTrustHint: "unknown"}
  },
  execute: f
});`);
    expect(registration.valid).toBe(true);
    expect(registration.effect_hint).toBe("none");
    expect(registration.output_trust_hint).toBeNull();
  });

  it("rejects an invalid outputSchema inside naturalLanguageProperties", () => {
    const registration = only(`window.toolManager.registerTool({
  name: "search",
  naturalLanguageProperties: {
    description: "Search products",
    inputSchema: {type: "object"},
    outputSchema: "not-an-object"
  },
  execute: f
});`);
    expect(registration.valid).toBe(false);
    expect(registration.output_schema).toBe("invalid");
    expect(registration.issues).toContain("output_schema");
  });

  it("accepts window.toolManager optional chaining, whitespace, and aliases", () => {
    const validNl =
      "naturalLanguageProperties: {description: 'b', inputSchema: {type: 'object'}, outputSchema: {type: 'object'}}";
    expect(
      registrations(`window ?. toolManager ?. registerTool ({name: 'a', ${validNl}, execute: f})`),
    ).toHaveLength(1);
    const aliased = only(
      `const tm = window.toolManager; tm.registerTool({name: 'a', ${validNl}, execute: f});`,
    );
    expect(aliased.valid).toBe(true);
    const fallback = only(
      `const api = window.toolManager ?? document.modelContext; api?.registerTool({name: 'a', ${validNl}, execute: f});`,
    );
    expect(fallback.valid).toBe(true);
  });

  it("ignores an identifier prefix or member prefix before window.toolManager", () => {
    expect(
      registrations(
        "mywindow.toolManager.registerTool({name: 'a', naturalLanguageProperties: {description: 'b'}, execute: f});",
      ),
    ).toEqual([]);
    expect(
      registrations(
        "this.window.toolManager.registerTool({name: 'a', naturalLanguageProperties: {description: 'b'}, execute: f});",
      ),
    ).toEqual([]);
  });
});

describe("registrations: the call pattern", () => {
  it("accepts optional chaining and whitespace around the dot", () => {
    expect(
      registrations(
        "document . modelContext ?. registerTool ({name: 'a', description: 'b', execute: f})",
      ),
    ).toHaveLength(1);
  });

  it("starts a receiver at the first identifier start after leading digits", () => {
    // The receiver `ctx` follows the digits `9`, and the alias assignment names `ctx`.
    expect(registrations("ctx = document.modelContext; 9ctx.registerTool({})")).toHaveLength(1);
  });

  it("finds a receiver alias only in the 800 bytes before the call", () => {
    const near = `const ctx = document.modelContext;${repeat(" ", 700)}ctx.registerTool({})`;
    const far = `const ctx = document.modelContext;${repeat(" ", 800)}ctx.registerTool({})`;
    expect(registrations(near)).toHaveLength(1);
    expect(registrations(far)).toEqual([]);
  });

  it("counts the 800-byte window in UTF-8 bytes", () => {
    // 400 two-byte characters fill the window, so the assignment before them is out of reach.
    const source = `ctx = document.modelContext;${repeat("é", 400)}ctx.registerTool({})`;
    expect(registrations(source)).toEqual([]);
    const shorter = `ctx = document.modelContext;${repeat("é", 385)}ctx.registerTool({})`;
    expect(registrations(shorter)).toHaveLength(1);
  });

  it("finds a nested registration inside the arguments of another", () => {
    const source =
      "document.modelContext.registerTool({name: 'a', execute: () => document.modelContext.registerTool({})})";
    expect(registrations(source)).toHaveLength(2);
  });

  it("skips a call whose parenthesis never closes", () => {
    expect(registrations("document.modelContext.registerTool({name: 'a'")).toEqual([]);
  });

  it("ignores parentheses in strings and comments of the arguments", () => {
    const registration = only(
      'document.modelContext.registerTool({name: \'a)\', description: "b\\")" /* ) */, // )\n execute: f})',
    );
    expect(registration.name).toBe("a)");
    expect(registration.description).toBe('b\\")');
    expect(registration.valid).toBe(false);
    // The line comment stays in the next entry, so `execute` is not found. Elixir 1.20 gives the same.
    expect(registration.issues).toEqual(["name_format", "execute"]);
  });
});

describe("registrations: hostile input", () => {
  it("ignores a long identifier prefix before registerTool", () => {
    expect(registrations(`${repeat("a", 1_000)}.registerTool`)).toEqual([]);
  });

  it("scans a long identifier run in linear time", scalingTestOptions, () => {
    expectLinearTime(125_000, (size) => `${repeat("a", size)}.registerTool`, registrations);
  });

  it("finds a valid call after many unclosed calls on a large page", () => {
    // Elixir 1.20 finds the valid registration here (5.10 partial, one tool).
    const source = `${repeat("document.modelContext.registerTool(\n", 12)}${repeat("a ", 300_000)}document.modelContext.registerTool({name:"search-products",description:"Search products",execute:async()=>1})`;
    const found = registrations(source);
    expect(
      Arr.map(
        Arr.filter(found, (registration) => registration.valid),
        (registration) => registration.name,
      ),
    ).toEqual(["search-products"]);
  });

  it(
    "stops at the budget on many unclosed calls",
    () => {
      const source = repeat("document.modelContext.registerTool(", 60_000);
      // An absolute cap: the scan has a fixed budget of work per source, and
      // the cap checks that the scan stops at that budget.
      const started = cpuNow();
      expect(registrations(source)).toEqual([]);
      expect(cpuNow() - started).toBeLessThan(2_000);
    },
    heavyTestTimeout,
  );
});
