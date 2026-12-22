/**
 * The AP2 fix example of the catalog must give the current pass of 4.16:
 * the AP2 extension in capabilities.extensions, not the legacy field.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Result from "effect/Result";
import ap2 from "../../../../../priv/methodology/checkpoints/ia.ap2.json" with { type: "json" };
import { checkAp2 } from "../../../src/checkers/agent-protocols/commerce.ts";
import { decodeJson, isJsonObject } from "../../../src/json.ts";

describe("4.16 AP2 advice", () => {
  it("gives an example that declares AP2 in capabilities.extensions", () => {
    const fragment = ap2.fix.steps[0]?.code_example ?? "";
    const card = Result.getOrThrow(decodeJson(`{"name": "Example agent", ${fragment}}`));
    expect(isJsonObject(card)).toBe(true);
    const checkpoint = checkAp2(isJsonObject(card) ? card : null, true, "capabilities");
    expect(checkpoint).toMatchObject({
      status: "pass",
      details: "The agent card declares AP2 in capabilities.extensions.",
    });
  });
});
