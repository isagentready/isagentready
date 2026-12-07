/** The inputs that the semantics checks share: the raw page, its scan tables and its element index. */
import { parseDocument } from "../../html/parser.ts";
import { type AccessibleText, makeAccessibleText } from "./accessible.ts";
import { indexPage, type PageTree } from "./document.ts";
import { makeMarkup, type Markup } from "./markup.ts";

export interface SemanticsPage {
  readonly html: string;
  readonly markup: Markup;
  readonly tree: PageTree;
  readonly text: AccessibleText;
}

/** Parses the page one time for all checks. */
export const readPage = (html: string): SemanticsPage => {
  const tree = indexPage(parseDocument(html));
  return { html, markup: makeMarkup(html), tree, text: makeAccessibleText(tree) };
};
