/**
 * The checks of methodology `2027-01` that read the page as a browser does
 * (`semanticsReading: "document"`). Each example is valid HTML that the
 * source patterns of `2026-10-30` misread, so both results are here.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { expectLinearTime, scalingTestOptions } from "@isagentready/test-support/scaling";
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
    ["an image in a template", '<template><img src="a.png"></template>', "fail", "skip"],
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

  it("reads the title of the document, not a title in a comment, a script or an SVG", () => {
    const title = "<title>Welcome to Amsterdam</title>";
    for (const before of [
      "<!--<title>&nbsp;</title>-->",
      "<script>const x = '<title>x</title>'</script>",
      "<template><title>x</title></template>",
    ]) {
      expect(statusOf("3.12", `<html><head>${before}${title}</head></html>`)).toEqual([
        "pass",
        { title: "Welcome to Amsterdam", length: 20 },
      ]);
    }
    expect(statusOf("3.12", body("<svg><title>Menu of the page</title></svg>"))[0]).toBe("fail");
  });

  it("counts a run of white space as one character", () => {
    const html = "<html><head><title>Paris&#32;&#32;&#32;&#32;XY</title></head></html>";
    expect(statusOf("3.12", html)).toEqual([
      "partial",
      { title: "Paris&#32;&#32;&#32;&#32;XY", length: 8 },
    ]);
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
    ["a disabled fieldset", "<fieldset disabled><button>x</button></fieldset>", "pass"],
    ["a container with the hidden attribute", '<p hidden><a href="/x">x</a></p>', "pass"],
    ["a container that is not displayed", '<p style="display:none"><a href="/x">x</a></p>', "pass"],
    ["a link", '<a href="/x">x</a>', "partial"],
    ["a button", "<button>x</button>", "partial"],
    ["an element with tabindex 0", '<span tabindex="0">x</span>', "partial"],
    ["an editable element", '<input type="hidden"><p contenteditable>x</p>', "partial"],
    [
      "a button in the legend of a disabled fieldset",
      "<fieldset disabled><legend><button>x</button></legend></fieldset>",
      "partial",
    ],
    ["a link in an element", '<p><span><a href="/x">x</a></span></p>', "partial"],
  ])("judges %s", (_name, content, next) => {
    expect(status("3.14", hidden(content))).toEqual(["partial", next]);
  });

  it("counts an element with two reasons one time", () => {
    expect(statusOf("3.14", hidden('<a href="/x" tabindex="0">x</a>'))[1]).toMatchObject({
      focusable_hidden: 1,
    });
  });

  it("counts hidden focusable buttons inside a container with many attributes", () => {
    const attributes = Arr.join(
      Arr.makeBy(10, (index) => `d${index}`),
      " ",
    );
    const buttons = Str.repeat(10)("<button>x</button>");
    const page = body(
      `<p aria-hidden="true"><button>x</button></p><div ${attributes} aria-hidden="true">${buttons}</div>`,
    );
    expect(statusOf("3.14", page)[1]).toMatchObject({ focusable_hidden: 11 });
  });

  it("reads the attributes of a container one time, not for each child", scalingTestOptions, () => {
    const page = (count: number): string => {
      const attributes = Arr.join(
        Arr.makeBy(count, (index) => `d${index}`),
        " ",
      );
      const buttons = Str.repeat(count)("<button>x</button>");
      return body(
        `<p aria-hidden="true"><button>x</button></p><div ${attributes} aria-hidden="true">${buttons}</div>`,
      );
    };
    expectLinearTime(2_000, page, (html) => checkSemantics(html, checkerRules202701));
  });

  it("adds no page that the source pattern did not find", () => {
    const menu = '<ul><li>Menu</li></ul></div><div><a href="/x">x</a>';
    const drawer = '<div><p>Menu</p></div><a href="/x">x</a>';
    expect(status("3.14", hidden(menu))).toEqual(["pass", "pass"]);
    expect(status("3.14", hidden(drawer))).toEqual(["pass", "pass"]);
  });
});

describe("3.13 button accessible names", () => {
  const component = (button: string, content = ""): string =>
    `<x-a><template shadowrootmode="open">${button}</template>${content}</x-a>`;

  it.each([
    // The browser shows its own text on these two (html-aam 1.0, 4.1.2).
    ["a submit input without a value", '<input type="submit">', "fail", "pass"],
    ["a reset input without a value", '<input type="reset">', "fail", "pass"],
    ["an image input with alt text", '<input type="image" alt="Search">', "fail", "pass"],
    ["an image with alt text", '<button><img alt="Search"></button>', "fail", "pass"],
    ["an unquoted label", "<button aria-label=Close></button>", "fail", "pass"],
    ["a quote in the label", `<button aria-label="'90s"></button>`, "fail", "pass"],
    ["a label element", '<label for="a">Go</label><button id="a"></button>', "fail", "pass"],
    ["a label around it", '<label>Go <input type="button"></label>', "fail", "pass"],
    ["a title on an input", '<input type="button" title="Go">', "fail", "pass"],
    ["a title inside", '<button><i title="Close"></i></button>', "pass", "pass"],
    ["a label inside", '<button><span aria-label="Close"></span></button>', "pass", "pass"],
    ["an SVG title", "<button><svg><title>Close</title></svg></button>", "pass", "pass"],
    ["a submit input with a value", '<input type="submit" value="Go">', "pass", "pass"],
    ["a role on another element", '<li role="button">Go</li>', "skip", "pass"],
  ])("finds the name of %s", (_name, html, old, next) => {
    expect(status("3.13", body(html))).toEqual([old, next]);
  });

  it.each([
    ["an empty value", '<input type="submit" value="">', "fail"],
    ["an input button without a value", '<input type="button">', "fail"],
    ["the value of an image input", '<input type="image" value="x">', "pass"],
    ["a reference to no element", '<button aria-labelledby="none"></button>', "pass"],
    ["a blank label", '<button aria-label=" "></button>', "pass"],
    ["a space character", "<button>&nbsp;</button>", "pass"],
    ["hidden text", '<button><i aria-hidden="true">close</i></button>', "pass"],
    ["a hidden title", '<button><i aria-hidden="true" title="Close"></i></button>', "pass"],
    ["a style text", "<button><style>a{}</style></button>", "pass"],
    ["an image without alt text", '<button><img src="a.png"></button>', "fail"],
  ])("finds no name in %s", (_name, html, old) => {
    expect(status("3.13", body(html))).toEqual([old, "fail"]);
  });

  it.each([
    ["hidden", "<button hidden></button>"],
    ["in a template", "<template><button></button></template>"],
    ["in a comment", "<!-- <button></button> -->"],
  ])("does not count a button that is %s", (_name, html) => {
    expect(status("3.13", body(html))).toEqual(["fail", "skip"]);
    expect(statusOf("3.13", body(`${html}<button>Go</button>`))).toEqual([
      "pass",
      { buttons: 1, named: 1, missing: 0 },
    ]);
  });

  it("counts the buttons in a part that React streams", () => {
    const script = '<script>$RC("B:0","S:0")</script>';
    const part = (attributes: string): string => `<div ${attributes}><button></button></div>`;
    expect(status("3.13", body(part('hidden id="S:0"') + script))).toEqual(["fail", "fail"]);
    expect(status("3.13", body(`<div hidden>${part('hidden id="S:0"')}</div>${script}`))).toEqual([
      "fail",
      "skip",
    ]);
    for (const html of [
      part('hidden id="S:0"'),
      part('hidden id="S:foo"') + script,
      part('id="S:0" style="display:none"') + script,
    ]) {
      expect(statusOf("3.13", body(html))[0]).toBe("skip");
    }
  });

  it.each([
    ["an image with the role", '<img alt="Go" role="button">', "pass"],
    ["an image with the role and no alt text", '<img src="a.png" role="button">', "fail"],
    [
      "hidden text inside a referenced hidden element",
      '<button aria-labelledby="n"></button><b hidden id="n"><i hidden>Open</i></b>',
      "pass",
    ],
    [
      "a referenced hidden element without text",
      '<button aria-labelledby="n"></button><b hidden id="n"><style>a{}</style></b>',
      "fail",
    ],
    ["a label for an empty id", '<button></button><label for="">Go</label>', "fail"],
    ["an inert part", "<div inert><button></button></div>", "skip"],
  ])("reads %s", (_name, html, next) => {
    expect(statusOf("3.13", body(html))[0]).toBe(next);
  });

  it("gives a label to the first element with the id in the same tree", () => {
    const label = '<label for="x">Go</label>';
    const button = '<button id="x"></button>';
    expect(statusOf("3.13", body(label + button + button))[1]).toMatchObject({ named: 1 });
    expect(statusOf("3.13", body(component(label + button)))[0]).toBe("pass");
    expect(statusOf("3.13", body(label + component(button)))[0]).toBe("fail");
    expect(statusOf("3.13", body(button + label + component(label + button)))[0]).toBe("pass");
    expect(statusOf("3.13", body(component("<label>Go <button></button></label>")))[0]).toBe(
      "pass",
    );
  });

  it.each([
    ["the content of its own slot", '<slot name="go"></slot>', '<b slot="go">Go</b>', "pass"],
    ["content of the default slot", '<slot name="go"></slot>', "Go", "fail"],
    ["the alt text of a slotted image", "<slot></slot>", '<img alt="Go">', "pass"],
    ["a title in the slotted content", "<slot></slot>", '<b><i title="Go"></i></b>', "pass"],
    ["hidden slotted content", "<slot></slot>", "<b hidden>Go</b>", "fail"],
  ])("names a button in a shadow root by %s", (_name, slot, content, next) => {
    expect(statusOf("3.13", body(component(`<button>${slot}</button>`, content)))[0]).toBe(next);
  });

  const slotButton = "<button><slot></slot></button>";
  const reference = '<button aria-labelledby="n"></button>';

  it.each([
    ["a hidden slot", component("<button><slot hidden></slot></button>", "Go"), "fail"],
    [
      "a slot in a hidden element",
      component('<button><b aria-hidden="true"><slot></slot></b></button>', "Go"),
      "fail",
    ],
    [
      "a visible reference with hidden text in a shadow root",
      component(`${reference}<span id="n"><b hidden>Go</b></span>`),
      "fail",
    ],
    ["a reference in a shadow root", component(`${reference}<b id="n">Go</b>`), "pass"],
    ["a reference to a slot", component(`${reference}<b id="n"><slot></slot></b>`, "Go"), "pass"],
    ["a reference out of a shadow root", `${component(reference)}<b id="n">Go</b>`, "fail"],
    ["a hidden reference to an image", `${reference}<b hidden id="n"><img alt="Go"></b>`, "pass"],
    [
      "a reference that only another reference names",
      `${reference}<b id="n" aria-labelledby="m"></b><i id="m">Go</i>`,
      "fail",
    ],
    [
      "an id that a template also has",
      '<template><i id="x"></i></template><label for="x">Go</label><button id="x"></button>',
      "pass",
    ],
    [
      "a slot that a template also has",
      component(`<template><slot></slot></template>${slotButton}`, "Go"),
      "pass",
    ],
    [
      "a reference to text in a template",
      `${reference}<b id="n" hidden><template><i>Go</i></template></b>`,
      "fail",
    ],
    [
      "a slotted element with a reference",
      `${component(slotButton, '<b role="img" aria-labelledby="n"></b>')}<i id="n">Go</i>`,
      "pass",
    ],
  ])("reads the tree of %s", (_name, html, next) => {
    expect(statusOf("3.13", body(html))[0]).toBe(next);
  });

  it("does not count a button that no slot shows", () => {
    expect(statusOf("3.13", body(component("Text", "<button></button>")))[0]).toBe("skip");
    expect(statusOf("3.13", body(component("<slot></slot>", "<button></button>")))[0]).toBe("fail");
  });

  it.each([
    ["an own name", component("<button>Go</button>"), "pass", "pass"],
    ["no name", component("<button></button>", "Go"), "fail", "fail"],
    ["a slot with content", component("<button><slot></slot></button>", "Go"), "fail", "pass"],
    ["a slot with an icon", component("<button><slot></slot></button>", "<svg/>"), "fail", "fail"],
    [
      "a slot in a slot",
      component(component("<button><slot></slot></button>", "<slot></slot>"), "Go"),
      "fail",
      "pass",
    ],
  ])("reads a button in a shadow root with %s", (_name, html, old, next) => {
    expect(status("3.13", body(html))).toEqual([old, next]);
  });

  it("reads nested buttons and shadow templates accurately", () => {
    const page = body(
      `${Str.repeat(10)('<div role="button">')}<i title="x"></i>${Str.repeat(10)("</div>")}`,
    );
    const components = body(
      `${Str.repeat(10)('<x-a><template shadowrootmode="open"><button><slot></slot></button>')}${Str.repeat(10)("</template><slot></slot></x-a>")}`,
    );
    const names = Arr.makeBy(10, (index) => `data-${index}`);
    const attributes = body(
      `<x-a><template ${Arr.join(names, " ")} shadowrootmode="open">${Str.repeat(10)('<button title="x"></button>')}</template></x-a>`,
    );
    expect(statusOf("3.13", page)[0]).toBe("pass");
    expect(statusOf("3.13", components)).toEqual(["fail", { buttons: 10, named: 0, missing: 10 }]);
    expect(statusOf("3.13", attributes)[1]).toMatchObject({ named: 10 });
  });

  it("reads nested buttons in linear time", scalingTestOptions, () => {
    const page = (count: number): string =>
      body(
        `${Str.repeat(count)('<div role="button">')}<i title="x"></i>${Str.repeat(count)("</div>")}`,
      );
    const components = (count: number): string =>
      body(
        `${Str.repeat(count)('<x-a><template shadowrootmode="open"><button><slot></slot></button>')}${Str.repeat(count)("</template><slot></slot></x-a>")}`,
      );
    expectLinearTime(2_000, page, (html) => checkSemantics(html, checkerRules202701));
    expectLinearTime(500, components, (html) => checkSemantics(html, checkerRules202701));
    const attributes = (count: number): string => {
      const names = Arr.makeBy(count, (index) => `data-${index}`);
      const buttons = Str.repeat(count)('<button title="x"></button>');
      return body(
        `<x-a><template ${Arr.join(names, " ")} shadowrootmode="open">${buttons}</template></x-a>`,
      );
    };
    expectLinearTime(2_000, attributes, (html) => checkSemantics(html, checkerRules202701));
  });
});

describe("3.15 dynamic widget state", () => {
  const details = "<details><summary>More</summary><p>Text</p></details>";

  it("does not ask for ARIA state on native elements", () => {
    expect(status("3.15", body(details))).toEqual(["fail", "skip"]);
    expect(status("3.15", body("<dialog>Hello</dialog>"))).toEqual(["fail", "skip"]);
    expect(status("3.15", body('<dialog role="dialog" open>Hi</dialog>'))).toEqual([
      "fail",
      "skip",
    ]);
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

  it.each([
    ["<output hidden></output>", 0],
    ["<template><output></output></template>", 0],
    ['<output aria-live="off"></output>', 0],
    ['<output aria-live="polite"></output>', 1],
    ['<output role="status"></output>', 1],
    ["<output></output>", 1],
  ])("counts the live regions of %s", (html, regions) => {
    const tab = '<div role="tab">One</div>';
    expect(statusOf("3.15", body(tab + html))[1]).toMatchObject({ live_regions: regions });
  });
});
