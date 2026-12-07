import { expect, test } from "vite-plus/test";
import { highlight } from "./highlight.ts";

const kinds = (code: string, language: Parameters<typeof highlight>[1]): ReadonlyArray<string> =>
  highlight(code, language)
    .filter((token) => token.kind !== "w")
    .map(
      (token) =>
        `${token.kind ?? "-"}:${token.text}${token.group === undefined ? "" : `#${token.group}`}`,
    );

test("marks the keys, strings, numbers and constants of JSON", () => {
  expect(kinds('{"score": 82, "ok": true, "name": "a"}', "json")).toEqual([
    "p:{",
    'nt:"score"',
    "p::",
    "m:82",
    "p:,",
    'nt:"ok"',
    "p::",
    "kc:true",
    "p:,",
    'nt:"name"',
    "p::",
    's2:"a"',
    "p:}",
  ]);
});

test("pairs each HTML tag start with its end", () => {
  expect(kinds('<a href="/x">Go</a>', "html")).toEqual([
    "p:<#1",
    "nt:a",
    "na:href",
    "o:=",
    's:"/x"',
    "p:>#1",
    "s:Go",
    "p:</#2",
    "nt:a",
    "p:>#2",
  ]);
});

test("marks the white space after a self-closing tag as white space", () => {
  const tokens = highlight("<br/> <p>", "html");
  expect(tokens.find((token) => token.text === " " && token.kind !== "w")).toBeUndefined();
});

test("marks HEEx components, comments and doctypes", () => {
  expect(kinds("<!DOCTYPE html><!-- note --><.link :if={x}>", "heex").slice(0, 4)).toEqual([
    "cp:<!DOCTYPE html>",
    "c:<!-- note -->",
    "p:<#1",
    "nf:.link",
  ]);
});

test("pairs the Elixir delimiters and names the defined functions", () => {
  expect(kinds("def run(x), do: x\ndefmodule A do\nend", "elixir")).toEqual([
    "kd:def",
    "nf:run",
    "p:(#1",
    "n:x",
    "p:)#1",
    "p:,",
    "ss:do",
    "p::",
    "n:x",
    "kd:defmodule",
    "nc:A",
    "k:do#2",
    "k:end#2",
  ]);
});

test("marks JavaScript keywords, functions and comments", () => {
  expect(kinds("const a = f(1); // done", "javascript")).toEqual([
    "kd:const",
    "n:a",
    "o:=",
    "nf:f",
    "p:(",
    "m:1",
    "p:)",
    "p:;",
    "c1:// done",
  ]);
});

test("gives one plain token for a language without a lexer", () => {
  expect(highlight("a: 1", "yaml")).toEqual([{ kind: null, text: "a: 1" }]);
});

test("marks an unknown character as an error", () => {
  expect(kinds("§", "json")).toEqual(["err:§"]);
});
