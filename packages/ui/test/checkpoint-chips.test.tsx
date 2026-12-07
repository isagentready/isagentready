import { describe, expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CheckpointChips } from "../src/features/checkpoint-chips.tsx";

const definition = { stage: "find", strength: "must", evidenceType: "scanner_data" };

describe("CheckpointChips", () => {
  it("names the detail link after the checkpoint when the page gives the name", () => {
    const named = renderToStaticMarkup(
      <CheckpointChips definition={definition} detailPath="/en/x" checkpointName="robots.txt" />,
    );
    expect(named).toContain('aria-label="Details: robots.txt"');
    const plain = renderToStaticMarkup(
      <CheckpointChips definition={definition} detailPath="/en/x" />,
    );
    expect(plain).not.toContain("aria-label");
  });
});
