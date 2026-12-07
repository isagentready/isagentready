import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import clashBoldOpenType from "../../../.cache/fonts/clash-display/ClashDisplay-Bold.otf?inline";
import clashBold from "../../../.cache/fonts/clash-display/ClashDisplay-Bold.woff2?inline";
import clashMedium from "../../../.cache/fonts/clash-display/ClashDisplay-Medium.woff2?inline";
import clashSemibold from "../../../.cache/fonts/clash-display/ClashDisplay-Semibold.woff2?inline";
import dmSansBold from "../fonts/DMSans-Bold.ttf?inline";
import dmSansMedium from "../fonts/DMSans-Medium.ttf?inline";
import dmSansVariable from "../fonts/DMSans-Variable.woff2?inline";
import { FONT_FILES } from "../scripts/font-files.ts";
import { FONT_BASE64 } from "../src/font-data.ts";
import { dataUriBase64 } from "./support/data-uri.ts";

const files: Readonly<Record<string, string>> = {
  "ClashDisplay-Bold.woff2": clashBold,
  "ClashDisplay-Semibold.woff2": clashSemibold,
  "ClashDisplay-Medium.woff2": clashMedium,
  "ClashDisplay-Bold.otf": clashBoldOpenType,
  "DMSans-Variable.woff2": dmSansVariable,
  "DMSans-Medium.ttf": dmSansMedium,
  "DMSans-Bold.ttf": dmSansBold,
};

describe("font data", () => {
  it.each(Arr.map(FONT_FILES, (file) => [file.name] as const))(
    "embeds %s with the bytes of the file",
    (name) => {
      expect(FONT_BASE64[name]).toBe(dataUriBase64(files[name] ?? ""));
    },
  );

  it("embeds each listed file and no other", () => {
    const listed = Arr.sort(
      Arr.map(FONT_FILES, (file) => file.name),
      Order.String,
    );
    expect(Arr.sort(Record.keys(FONT_BASE64), Order.String)).toEqual(listed);
    expect(Arr.sort(Record.keys(files), Order.String)).toEqual(listed);
  });
});
