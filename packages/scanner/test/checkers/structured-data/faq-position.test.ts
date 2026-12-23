/**
 * The place of the FAQ schema texts on the page: checkpoint 2.7 under
 * methodology `2027-01`. The failing cases also run the older rules.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import { expectLinearTime, heavyTestTimeout } from "@isagentready/test-support/scaling";
import { elixirCheckerRules } from "../../../src/checker-rules.ts";
import { checkStructuredData } from "../../../src/checkers/structured-data.ts";
import { faqPlacement, passageOf } from "../../../src/checkers/structured-data/faq-position.ts";
import { textNodes } from "../../../src/checkers/structured-data/text-nodes.ts";
import type { Checkpoint } from "../../../src/checkpoint.ts";
import { parseFragment } from "../../../src/html/parser.ts";
import { checkerRules202701 } from "../../../src/methodology-2027-01.ts";
import { checkpointOf, pageHtml, schema } from "./support.ts";

const url = "https://example.com/";

type Pair = readonly [question: string, answer: string];

const faqSchema = (pairs: ReadonlyArray<Pair>) =>
  schema("FAQPage", {
    mainEntity: Arr.map(pairs, ([name, text]) => ({
      "@type": "Question",
      name,
      acceptedAnswer: { "@type": "Answer", text },
    })),
  });

const items = (pairs: ReadonlyArray<Pair>): string =>
  Arr.join(
    Arr.map(pairs, ([question, answer]) => `<h3>${question}</h3><p>${answer}</p>`),
    "",
  );

const faq = (content: string): string =>
  `<main><section class="faq"><h2>FAQ</h2>${content}</section></main>`;

const run = (html: string, rules = checkerRules202701): Checkpoint | undefined =>
  checkpointOf(
    Effect.runSync(checkStructuredData({ url, finalUrl: url, html }, undefined, rules)),
    "2.7",
  );

const both = (declared: ReadonlyArray<Pair>, body: string) => {
  const html = pageHtml([faqSchema(declared)], body);
  return { next: run(html), old: run(html, elixirCheckerRules("2026-10-30")) };
};

const how: Pair = ["How?", "Online."];
const when: Pair = ["When?", "Today."];
const where: Pair = ["Where?", "In Utrecht."];

const misplaced =
  "At least one answer in the FAQPage schema does not stand below its question on the page.";
const cut =
  "A question or an answer in the FAQPage schema starts or ends in the middle of a word or a number on the page.";

describe("the place of the FAQ schema texts", () => {
  it.each([
    ["two swapped answers", ["Today.", "Online."]],
    ["two swapped answers of three", ["Online.", "In Utrecht.", "Today."]],
    ["answers that move one question up", ["Today.", "In Utrecht.", "Online."]],
  ])("fails %s", (_name, answers) => {
    const shown = Arr.take([how, when, where], answers.length);
    const declared = Arr.map(shown, ([question], index): Pair => [question, answers[index] ?? ""]);
    const { next, old } = both(declared, faq(items(shown)));
    expect(next).toMatchObject({
      status: "fail",
      reason_code: "faq_schema_mismatch",
      details: misplaced,
    });
    expect(old?.status).toBe("pass");
  });

  it("reads the place of answers with other quotes and with a heading that the schema leaves out", () => {
    const content =
      "<h2>Still have questions?</h2><h3>What\u2019s open?</h3><p>The \u201Cmain\u201D of\u00ADfice.</p><h3>When?</h3><p>Today.</p>";
    const open = "What's open?";
    const office = 'The "main" office.';
    expect(
      both(
        [
          [open, office],
          ["When?", "Today."],
        ],
        faq(content),
      ).next?.status,
    ).toBe("pass");
    const swapped: ReadonlyArray<Pair> = [
      [open, "Today."],
      ["When?", office],
    ];
    expect(both(swapped, faq(content)).next?.details).toBe(misplaced);
  });

  it("reads the place of schema texts with other quotes and invisible characters", () => {
    const declared: ReadonlyArray<Pair> = [
      ["What\u2019s open?", "The \u201Cmain\u201D of\u00ADfice."],
    ];
    const content = items([["What's open?", 'The "main" office.']]);
    expect(both(declared, faq(content)).next?.status).toBe("pass");
  });

  it("does not read a question inside a heading that the schema leaves out", () => {
    const content = (answers: string): string =>
      `<h3>Where?</h3><h3>When?</h3><h4>Where and when?</h4>${answers}`;
    const declared: ReadonlyArray<Pair> = [where, when];
    const inOrder = "<p>In Utrecht.</p><p>Today.</p>";
    const swapped = "<p>Today.</p><p>In Utrecht.</p>";
    expect(both(declared, faq(content(inOrder))).next?.status).toBe("pass");
    expect(both(declared, faq(content(swapped))).next?.details).toBe(misplaced);
  });

  it("fails swapped answers on a page without an FAQ section", () => {
    const body = "<main><p>How?</p><p>Online.</p><p>When?</p><p>Today.</p></main>";
    const swapped: ReadonlyArray<Pair> = [
      ["How?", "Today."],
      ["When?", "Online."],
    ];
    expect(both(swapped, body).next?.details).toBe(misplaced);
    expect(both([how, when], body).next?.status).toBe("pass");
  });

  it.each([
    ["shows the FAQ two times", `${items([how, when])}${items([how, when])}`],
    ["shows two columns", "<h3>How?</h3><h3>When?</h3><p>Online.</p><p>Today.</p>"],
  ])("fails swapped answers on a page that %s", (_name, content) => {
    const swapped: ReadonlyArray<Pair> = [
      ["How?", "Today."],
      ["When?", "Online."],
    ];
    const body = `<main>${content}</main>`;
    expect(both(swapped, body).next?.details).toBe(misplaced);
    expect(both([how, when], body).next?.status).toBe("pass");
  });

  it.each([
    ["100 euros.", "0 euros."],
    ["1.000 euros.", "000 euros."],
    ["2,5 procent.", "5 procent."],
    ["It is unlimited.", "limited."],
    ["Costs 10 euros", "Costs 1"],
    ["Rate 2.5", "Rate 2"],
    ["1'000 euros.", "000 euros."],
    ["1\u202f000 euros.", "000 euros."],
    ["1\u200e\u202f000 euros.", "000 euros."],
    ["1\u202f\u200e000 euros.", "000 euros."],
    ["\u0e51\u0e50\u0e50 \u0e1a\u0e32\u0e17", "\u0e50 \u0e1a\u0e32\u0e17"],
    ["\u0661\u0660\u0660\u066b\u0665\u0660", "\u0665\u0660"],
  ])("fails when the page shows %s and the schema has %s", (shown, declared) => {
    const { next, old } = both([["How much?", declared]], faq(items([["How much?", shown]])));
    expect(next).toMatchObject({
      status: "fail",
      reason_code: "faq_schema_mismatch",
      details: cut,
    });
    expect(old?.status).toBe("pass");
  });

  it("fails a question that is only the end of another word", () => {
    const { next } = both([how], faq(items([["Knowhow?", "Online."]])));
    expect(next?.details).toBe(cut);
  });

  it.each<readonly [string, ReadonlyArray<Pair>, string]>([
    ["another order of the pairs", [when, how], items([how, when])],
    [
      "one answer for two questions",
      [how, ["When?", "Online."]],
      items([how, ["When?", "Online."]]),
    ],
    [
      "a list of the questions above the items",
      [how, when],
      `<ul><li>How?</li><li>When?</li></ul>${items([how, when])}`,
    ],
    [
      "a list of the questions in another order above the items",
      [how, when],
      `<ul><li>When?</li><li>How?</li></ul>${items([how, when])}`,
    ],
    [
      "the questions in one column and the answers in another column",
      [how, when, where],
      "<h3>How?</h3><h3>When?</h3><h3>Where?</h3><p>Online.</p><p>Today.</p><p>In Utrecht.</p>",
    ],
    [
      "rows with two questions above their two answers, one inside the other",
      [how, ["When?", "Online. Today."], where, ["Why?", "No."]],
      "<h3>How?</h3><h3>When?</h3><p>Online.</p><p>Online. Today.</p><h3>Where?</h3><h3>Why?</h3><p>In Utrecht.</p><p>No.</p>",
    ],
    [
      "a list of the questions above two columns",
      [how, when],
      "<ul><li>When?</li><li>How?</li></ul><h3>How?</h3><h3>When?</h3><p>Online.</p><p>Today.</p>",
    ],
    [
      "an answer that also holds the text of another answer",
      [how, ["When and how?", "Today."]],
      "<h3>How?</h3><p>Online.</p><p>Today.</p><h3>When and how?</h3><p>Today.</p><p>Online.</p>",
    ],
    [
      "another answer between a question and its answer",
      [how, when],
      "<h3>How?</h3><p>Not today.</p><p>Online.</p><h3>When?</h3><p>Today.</p>",
    ],
    [
      "a question that holds another question",
      [how, ["When and how?", "Today."]],
      `<ul><li>When and how?</li><li>How?</li></ul>${items([how, ["When and how?", "Today."]])}`,
    ],
    [
      "a label between the question and the answer",
      [how],
      "<h3>How?</h3><span>+</span><span>A</span><p>Online.</p>",
    ],
    [
      "an answer in a text node of its own, without a space before it",
      [["How much?", "100 euros"]],
      "<h3>How much?</h3><p><b>Price</b><span>100 euros</span><b>per day</b></p>",
    ],
    [
      "a list of the questions above two columns, and a text that holds an answer again",
      [how, when],
      "<ul><li>How?</li><li>When?</li></ul><h3>How?</h3><h3>When?</h3><p>Online.</p><p>Today.</p><a>Register online.</a>",
    ],
    [
      "two columns between a link to another question and that question",
      [how, when, ["Where?", "Here."]],
      "<a>Where?</a><h3>How?</h3><h3>When?</h3><p>Online.</p><p>Today.</p><a>Register online.</a><h3>Where?</h3><p>Here.</p>",
    ],
    [
      "a text below two columns that holds an answer again",
      [how, when],
      "<h3>How?</h3><h3>When?</h3><p>Online.</p><p>Today.</p><a>Register online.</a>",
    ],
    [
      "two columns with the same answer for two questions",
      [how, ["When?", "Online."], where],
      "<h3>How?</h3><h3>When?</h3><h3>Where?</h3><p>Online.</p><p>Online.</p><p>In Utrecht.</p>",
    ],
    [
      "an amount after a year",
      [["When?", "100 euros."]],
      "<h3>When?</h3><p>In 2024 100 euros.</p>",
    ],
    [
      "an amount after a year with a no-break space",
      [["When?", "100 euros."]],
      "<h3>When?</h3><p>In 2026\u00a0100 euros.</p>",
    ],
    ["the first sentence of an answer", [how], items([["How?", "Online. Or call us."]])],
    [
      "a part of a text in a script without spaces",
      [["価格は?", "無料です"]],
      items([["価格は?", "はい無料ですよ"]]),
    ],
  ])("passes %s", (_name, declared, content) => {
    expect(both(declared, faq(content)).next?.status).toBe("pass");
  });

  it("fails a wrong answer below two columns that show one answer two times", () => {
    const content =
      "<h3>Delivery?</h3><h3>Free delivery?</h3><h3>Collection?</h3><p>Yes.</p><p>No.</p><p>Yes.</p>";
    const declared = (answers: ReadonlyArray<string>): ReadonlyArray<Pair> =>
      Arr.zip(["Delivery?", "Free delivery?", "Collection?"], answers);
    expect(both(declared(["Yes.", "No.", "Yes."]), faq(content)).next?.status).toBe("pass");
    expect(both(declared(["Yes.", "Yes.", "No."]), faq(content)).next?.details).toBe(misplaced);
    expect(both(declared(["Yes.", "No.", "No."]), faq(content)).next?.details).toBe(misplaced);
  });

  it.each([
    ["the panels in another order than the tabs", ["b", "a"]],
    ["the panels in the order of the tabs", ["a", "b"]],
  ])("reads %s through aria-controls", (_name, order) => {
    const texts: Readonly<Record<string, string>> = { a: "Online.", b: "Today." };
    const tabs =
      '<button role="tab" aria-controls="a">How?</button><button role="tab" aria-controls="b">When?</button>';
    const panels = Arr.join(
      Arr.map(order, (id) => `<div role="tabpanel" id="${id}">${texts[id]}</div>`),
      "",
    );
    expect(both([how, when], faq(tabs + panels)).next?.status).toBe("pass");
  });

  const tab = (id: string, text: string): string =>
    `<button aria-controls=" ${id} ">${text}</button>`;
  const panel = (id: string, text: string): string => `<div id="${id}">${text}</div>`;

  it.each([
    [
      "spaces around the ID",
      tab("a", "How?") + tab("b", "When?") + panel("b", "Today.") + panel("a", "Online."),
    ],
    [
      "the panels above the tabs",
      panel("b", "Today.") + panel("a", "Online.") + tab("a", "How?") + tab("b", "When?"),
    ],
    [
      "a panel whose only control is inside it",
      tab("a", "How?") +
        panel("b", `<h3>When?</h3>Today. ${tab("b", "Close")}`) +
        panel("a", "Online."),
    ],
  ])("reads panels with %s", (_name, content) => {
    expect(both([how, when], faq(content)).next?.status).toBe("pass");
  });

  it("keeps an answer in its place when its only control is inside it", () => {
    const closed = `<h3>How?</h3>${panel("a", `Online. ${tab("a", "Close")}`)}`;
    const tabs = tab("b", "When?") + tab("c", "Where?");
    const panels = panel("c", "In Utrecht.") + panel("b", "Today.");
    const swapped: ReadonlyArray<Pair> = [
      ["How?", "Today."],
      ["When?", "Online."],
    ];
    expect(both([how, when, where], faq(closed + tabs + panels)).next?.status).toBe("pass");
    expect(both(swapped, faq(`${closed}<h3>When?</h3><p>Today.</p>`)).next?.details).toBe(
      misplaced,
    );
  });

  it("does not read a panel in a hidden element", () => {
    const body = `<main><p aria-controls="a">How?</p><p>Today.</p><p aria-controls="b">When?</p><p>Online.</p><div hidden>${panel("a", "Online.")}${panel("b", "Today.")}</div></main>`;
    expect(both([how, when], body).next?.details).toBe(misplaced);
  });

  it("reads a panel after a control that directly follows it", () => {
    const nodes = parseFragment(panel("a", "Online.") + tab("a", "How?"));
    expect(textNodes(nodes, () => false, "panels")).toEqual(["How?", "Online."]);
    expect(textNodes(nodes, () => false, "document")).toEqual(["Online.", "How?"]);
  });

  it("keeps the text of two panels that open each other", () => {
    const panels = panel("a", `A${tab("b", "1")}`) + panel("b", `B${tab("a", "2")}`);
    const nodes = textNodes(parseFragment(`${panels}C`), () => false, "panels");
    expect([...nodes].sort()).toEqual(["1", "2", "A", "B", "C"]);
  });

  it("asks one time whether a panel with many controls is hidden", () => {
    const controls = Str.repeat(50)('<i aria-controls="a"></i>');
    const asked: Array<string> = [];
    textNodes(
      parseFragment(`${controls}<div id="a" hidden>Online.</div>`),
      (element) => {
        asked.push(element.tag);
        return element.tag === "div";
      },
      "panels",
    );
    expect(Arr.filter(asked, (tag) => tag === "div")).toHaveLength(1);
  });

  it("reads a control inside its own panel one time", () => {
    const item = (pair: Pair, id: string): string =>
      `<div id="${id}"><h3 aria-controls="${id}">${pair[0]}</h3><p>${pair[1]}</p></div>`;
    const body = faq(`${item(how, "a")}${item(when, "b")}`);
    const swapped: ReadonlyArray<Pair> = [
      ["How?", "Today."],
      ["When?", "Online."],
    ];
    expect(both([how, when], body).next?.status).toBe("pass");
    expect(both(swapped, body).next?.details).toBe(misplaced);
  });

  it("accepts an answer with a long HTML tag in the schema", () => {
    const answer = `<b title="${Str.repeat(900_000)("x")}">Online.</b>`;
    expect(both([["How?", answer]], faq(items([how]))).next?.status).toBe("pass");
  });

  it("does not judge texts that occur at too many places", () => {
    const passage = passageOf([Str.repeat(300_000)("a ")], (word) => word);
    expect(faqPlacement([{ question: ["a"], answer: ["b"] }], passage)).toBe("in_place");
  });

  it("does not judge a schema with too much text", () => {
    const long = Str.repeat(200_000)("a");
    const passage = passageOf([`q ${long}`], (word) => word);
    expect(faqPlacement([{ question: ["x"], answer: [long] }], passage)).toBe("in_place");
  });

  it.each<readonly [string, (size: number) => readonly [ReadonlyArray<Pair>, string]]>([
    [
      "swapped answers",
      (size) => {
        const pairs = Arr.makeBy(size, (index): Pair => [`Q${index}?`, `A${index}.`]);
        const swapped = Arr.map(pairs, ([question], index): Pair => [
          question,
          `A${size - 1 - index}.`,
        ]);
        return [swapped, items(pairs)];
      },
    ],
    [
      "one pair that the page and the schema repeat",
      (size) => [Arr.makeBy(size, () => how), items(Arr.makeBy(size, () => how))],
    ],
    [
      "answers that hold each other",
      (size) => [
        Arr.makeBy(Math.floor(Math.sqrt(size)), (index): Pair => [
          "Q?",
          Str.repeat(index + 1)("a"),
        ]),
        `<p>Q?</p><p>${Str.repeat(size * 20)("a")}</p>`,
      ],
    ],
  ])(
    "reads %s in linear time",
    (_name, input) => {
      expectLinearTime(
        // At 16 times this size, the schema text stays below the limit of the check.
        400,
        (size) => {
          const [declared, body] = input(size);
          return pageHtml([faqSchema(declared)], `<main>${body}</main>`);
        },
        (html) => run(html),
      );
    },
    heavyTestTimeout,
  );
});
