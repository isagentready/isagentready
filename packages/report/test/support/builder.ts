import { makeCheckpointCatalog } from "@isagentready/scanner/checkpoint-catalog";
import { makeReportBuilder } from "../../src/build.ts";
import type { TextDomain } from "../../src/build.ts";
import { catalogTexts } from "./texts.ts";

/** The public host of the Elixir test configuration. */
export const host = "isagentready.com";

export const catalog = makeCheckpointCatalog({ host });

export const builder = makeReportBuilder({ texts: catalogTexts, catalog });

/** The translation of a message id, or the id itself. */
export const catalogTextsFor = (domain: TextDomain, locale: string, msgid: string): string =>
  catalogTexts.lookup(domain, locale, msgid) || msgid;
