/**
 * The checks of methodology `2027-01` that read the page as a browser does
 * (`semanticsReading: "document"`). Each example is valid HTML that the
 * source patterns of `2026-10-30` misread, so both results are here.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import { elixirCheckerRules } from "../../src/checker-rules.ts";
import { checkSemantics } from "../../src/checkers/semantics.ts";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";

const statusOf = (id: string, html: string, rules = checkerRules202701) => {
  const item = Arr.filter(checkSemantics(html, rules).checkpoints, (each) => each.id === id)[0];
  return [item?.status, item?.observed];
};
const status = (id: string, html: string): ReadonlyArray<unknown> => [
  statusOf(id, html, elixirCheckerRules("2026-10-30"))[0],
  statusOf(id, html)[0],
];
const body = (content: string): string => `<html lang="en"><body>${content}</body></html>`;

describe("3.5 image alt text", () => {
  it.each([
    ["a bare alt attribute", '<img src="a.png" alt>', "fail", "pass"],
    ["an unquoted value", '<img src="a.png" alt=Logo>', "fail", "pass"],
    ["no alt attribute", '<img src="a.png">', "fail", "fail"],
    ["an image in a script text", `<script>x = '<img src="a.png">'</script>`, "fail", "skip"],
  ])("reads %s", (_name, html, old, next) => {
    expect(status("3.5", body(html))).toEqual([old, next]);
  });
});

describe("3.6 language attribute", () => {
  it.each([
    ["<html lang=nl><body></body></html>", "fail", "pass"],
    ['<html lang="nl-NL"><body></body></html>', "pass", "pass"],
    ['<html lang=""><body></body></html>', "fail", "fail"],
    ['<html data-x="lang"><body></body></html>', "fail", "fail"],
  ])("reads %s", (html, old, next) => {
    expect(status("3.6", html)).toEqual([old, next]);
  });
});

describe("3.12 document title", () => {
  const long = "Wij helpen je &#233;cht verder met verzekeren en meer - Centraal Voorbeeld";

  it("counts the characters that a browser shows", () => {
    const html = `<html><head><title>${long}</title></head></html>`;
    expect(status("3.12", html)).toEqual(["partial", "pass"]);
    // The report decodes the title, so the stored title stays as the page has it.
    expect(statusOf("3.12", html)[1]).toEqual({ title: long, length: 69 });
  });

  it("finds an empty title behind a character reference", () => {
    const html = "<html><head><title>&nbsp;</title></head></html>";
    expect(status("3.12", html)).toEqual(["partial", "fail"]);
  });
});

describe("the main region of the semantic structure", () => {
  const region = (open: string, close: string): string =>
    body(`${open}<h1>Title</h1><p>Text of the page.</p>${close}`);

  it('accepts role="main"', () => {
    const native = statusOf("ia.semantic-structure", region("<main>", "</main>"));
    const role = statusOf("ia.semantic-structure", region('<div role="main">', "</div>"));
    expect(role).toEqual(native);
    expect(role[0]).toBe("pass");
  });
});

describe("3.10 form field autocomplete", () => {
  const good = '<input name="email" type="email" autocomplete="email">';

  it("does not count a hidden field without a purpose as missing", () => {
    const trap = '<label style="display:none"><input name="phone" type="tel"></label>';
    expect(statusOf("3.10", body(`<form>${good}${trap}</form>`))).toEqual([
      "pass",
      { inputs: 1, with_autocomplete: 1, missing: 0 },
    ]);
  });

  it("keeps a hidden field that names its purpose, for example in a closed dialog", () => {
    expect(statusOf("3.10", body(`<div hidden><form>${good}</form></div>`))[0]).toBe("pass");
  });
});

describe("3.14 aria-hidden misuse", () => {
  const hidden = (content: string): string => body(`<div aria-hidden="true">${content}</div>`);

  it.each([
    ["a link out of the tab order", '<a href="/x" tabindex="-1">x</a>', "pass"],
    ["a hidden input", '<input type="hidden" name="a">', "pass"],
    ["a disabled button", "<button disabled>x</button>", "pass"],
    ["a container with the hidden attribute", '<p hidden><a href="/x">x</a></p>', "pass"],
    ["a container that is not displayed", '<p style="display:none"><a href="/x">x</a></p>', "pass"],
    ["a link", '<a href="/x">x</a>', "partial"],
    ["a button", "<button>x</button>", "partial"],
    ["an element with tabindex 0", '<span tabindex="0">x</span>', "partial"],
    ["a link in an element", '<p><span><a href="/x">x</a></span></p>', "partial"],
  ])("judges %s", (_name, content, next) => {
    expect(status("3.14", hidden(content))).toEqual(["partial", next]);
  });

  it("counts an element with two reasons one time", () => {
    expect(statusOf("3.14", hidden('<a href="/x" tabindex="0">x</a>'))[1]).toMatchObject({
      focusable_hidden: 1,
    });
  });

  it("adds no page that the source pattern did not find", () => {
    const menu = '<ul><li>Menu</li></ul></div><div><a href="/x">x</a>';
    const drawer = '<div><p>Menu</p></div><a href="/x">x</a>';
    expect(status("3.14", hidden(menu))).toEqual(["pass", "pass"]);
    expect(status("3.14", hidden(drawer))).toEqual(["pass", "pass"]);
  });
});

describe("3.15 dynamic widget state", () => {
  const details = "<details><summary>More</summary><p>Text</p></details>";

  it("does not ask for ARIA state on native elements", () => {
    expect(status("3.15", body(details))).toEqual(["fail", "skip"]);
    expect(status("3.15", body("<dialog>Hello</dialog>"))).toEqual(["fail", "skip"]);
  });

  it("still counts a custom widget beside a native one", () => {
    expect(statusOf("3.15", body(`${details}<div role="tab">One</div>`))).toEqual([
      "fail",
      { widgets: 1, state_attributes: 0, live_regions: 0 },
    ]);
  });

  it("counts an output element as a live region", () => {
    const button = '<button aria-expanded="false">Menu</button>';
    expect(status("3.15", body(`${button}<output></output>`))).toEqual(["partial", "pass"]);
  });
});
