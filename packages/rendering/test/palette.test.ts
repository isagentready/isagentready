import {
  categoryTonePrintHex,
  type HeadlineCategory,
  headlineCategoryTones,
} from "@isagentready/ui/category-tones";
import * as Arr from "effect/Array";
import * as Record from "effect/Record";
import { describe, expect, it } from "vite-plus/test";
import { headlineCategoryBgHex, headlineCategoryHex } from "../src/palette.ts";

/** The scored categories of methodology 2027-01: report id and design system slug. */
const slugs = {
  access_discovery: "access-discovery",
  readable_content: "readable-content",
  interaction: "interaction",
  agent_interfaces: "agent-interfaces",
} as const satisfies Record.ReadonlyRecord<string, HeadlineCategory>;

const ids = Record.keys(slugs);

describe("headline category colors of the PDF", () => {
  it("has a color for each scored category of methodology 2027-01", () => {
    expect(Record.keys(headlineCategoryHex)).toEqual(ids);
    expect(Record.keys(headlineCategoryBgHex)).toEqual(ids);
  });

  it("takes each color from the tone of the design system table", () => {
    const actual = Arr.map(ids, (id) => ({
      color: headlineCategoryHex[id],
      background: headlineCategoryBgHex[id],
    }));
    const expected = Arr.map(ids, (id) => categoryTonePrintHex[headlineCategoryTones[slugs[id]]]);
    expect(actual).toEqual(expected);
  });
});
