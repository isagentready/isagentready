/**
 * The Dutch texts use one word for one thing. The words are in the glossary of
 * `docs/development/i18n.md`.
 */
import { describe, expect, it } from "vite-plus/test";
import defaults from "../catalog/default.json" with { type: "json" };
import errors from "../catalog/errors.json" with { type: "json" };
import methodology from "../catalog/methodology.json" with { type: "json" };
import monitoring from "../catalog/monitoring.json" with { type: "json" };
import rendering from "../catalog/rendering.json" with { type: "json" };
import scanner from "../catalog/scanner.json" with { type: "json" };
import web from "../catalog/web.json" with { type: "json" };

const catalogs = [defaults, errors, methodology, monitoring, rendering, scanner, web];

/** Each word that the glossary replaces, with the word to use. */
const replaced: ReadonlyArray<readonly [pattern: RegExp, use: string]> = [
  [/controlepunt/iu, "checkpoint"],
  [/\bgerankt|\bgerangschikt|\brankings?\b/iu, "ranglijst"],
  [/\bmethodiek/iu, "methodologie"],
  [/methodologie(?:score|graad)/iu, "methodologiecijfer"],
  [/\bbranche|\bindustrie/iu, "sector"],
  [/agent-interface/iu, "agentinterface"],
  [/structured data/iu, "gestructureerde data"],
  [/readiness/iu, "gereedheid"],
  [/stable-core|stabiele-kern/iu, "stabiele kerndekking or stabiele kernscore"],
  [/vaardighe(?:id|den)/iu, "AI-skills"],
  [/\bfix(?:en|es)?\b/iu, "oplossen or oplossing"],
  [/homepagina/iu, "homepage"],
  [/canonical URL/iu, "canonieke URL"],
  [/workspace/iu, "werkruimte"],
  [/\bweging/iu, "gewicht"],
  [/radardiagram/iu, "radargrafiek"],
];

/** Names and job titles keep their English words. */
const names = /AI Agent Readiness Expert|^Agent Auth Readiness$/u;

describe("the Dutch glossary", () => {
  it.each(catalogs)("has no replaced word in the domain $domain", ({ messages }) => {
    const texts = messages.flatMap(({ id, translations }) =>
      translations.nl.map((text) => [id, text] as const),
    );
    expect(texts.length).toBeGreaterThan(0);
    const found = texts
      .filter(([, text]) => !names.test(text))
      .flatMap(([id, text]) =>
        replaced
          .filter(([pattern]) => pattern.test(text))
          .map(([, use]) => `${id}: use "${use}" in "${text}"`),
      );
    expect(found).toEqual([]);
  });
});
