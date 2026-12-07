import { describe, expect, it } from "@effect/vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ShareButtons } from "../src/features/share-buttons.tsx";

describe("ShareButtons", () => {
  it("encodes the share text as URI.encode_www_form/1 does", () => {
    const html = renderToStaticMarkup(
      <ShareButtons url="https://example.com/a b" title="x (grade B, methodology 1)! it's *" />,
    );
    expect(html).toContain("text=x+%28grade+B%2C+methodology+1%29%21+it%27s+%2A");
    expect(html).toContain("url=https%3A%2F%2Fexample.com%2Fa+b");
  });
});
