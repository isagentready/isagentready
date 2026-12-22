// @vitest-environment happy-dom
/**
 * A person who controls the browser by voice says the word that the button shows. The accessible
 * name of a copy button must contain that word (WCAG 2.5.3, Label in Name).
 */
import { m, overwriteGetLocale } from "@isagentready/i18n";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { CopyButton } from "../src/atoms/copy-button.tsx";

/** The names that the site gives to a copy button. `undefined` is the default name. */
const names: Readonly<Record<string, () => string | undefined>> = {
  default: () => undefined,
  command: m.default_copy_command_191b6e3f,
  code: m.default_copy_code_a9f41d53,
  link: m.default_copy_link_8a79ef66,
};

const cases = Object.keys(names).flatMap((name) => [
  { name, locale: "en" as const },
  { name, locale: "nl" as const },
]);

describe("the accessible name of a copy button", () => {
  afterEach(() => {
    overwriteGetLocale(() => "en");
  });

  it.each(cases)("contains the visible word for the $name name in $locale", ({ name, locale }) => {
    overwriteGetLocale(() => locale);
    const page = new DOMParser().parseFromString(
      renderToStaticMarkup(<CopyButton text="example" label={names[name]?.()} withText />),
      "text/html",
    );
    const button = page.querySelector("button");
    const visible = button?.querySelector("[data-copy-icon]")?.textContent ?? "";
    expect(visible).toBe(locale === "nl" ? "Kopieer" : "Copy");
    expect(button?.getAttribute("aria-label")).toContain(visible);
  });
});
