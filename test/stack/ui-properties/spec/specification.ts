/**
 * The Bombadil specification of the website. Bombadil checks each exported property in each
 * state that it captures, and picks each next step from the exported action generator.
 * The lane harness (`../bombadil.test.ts`) runs it against a local stack. See
 * `docs/development/ui-properties.md`.
 *
 * Bombadil runs this module in its own runtime and runs each extractor in the page, so the
 * module imports only `@antithesishq/bombadil`, `./site.ts` and `./routes.ts`, which imports
 * `./seededDomains.ts`.
 *
 * Each property of the page ignores a page of another origin (`elsewhere`). The error properties
 * ignore an error of the scripts of another origin (`isSiteError`).
 */
import { always, eventually, next, now, type Formula } from "@antithesishq/bombadil";
import { isAction } from "@antithesishq/bombadil/actions";
import {
  actions,
  extract,
  registerCustomAction,
  weighted,
  type Action,
} from "@antithesishq/bombadil/browser";
import {
  clicks,
  inputs,
  lastAction,
  navigation,
  scroll,
  waitOnce,
} from "@antithesishq/bombadil/browser/defaults/actions";
import { DEEP_LINKS, isSeededRankingLink, URL_FIELD_VALUES } from "./routes.ts";
import { isSiteError, originOf } from "./site.ts";

// Extractors. Each runs in the page for each captured state.

/**
 * The origin of the page. The history entry holds the requested URL, also when the browser shows its
 * own error page. Thus an error page for a URL of the website has the origin of the website, and the
 * properties check it.
 */
const pageOrigin = extract((state) => originOf(state.navigationHistory.current.url));

/** The origin of the first page, from `startsOnSite`. While it is `null`, each page is checked. */
let siteOrigin: string | null = null;

/** True when the page is a page of another origin than the website. */
const elsewhere = (): boolean =>
  siteOrigin !== null && pageOrigin.current !== null && pageOrigin.current !== siteOrigin;

/** The time of the state in milliseconds. */
const time = extract(() => Date.now());

const isHtml = extract((state) => state.document.contentType === "text/html");

/**
 * The HTTP status of the loaded document and its path. `null` before the navigation entry exists,
 * and after a client-side navigation: then the status belongs to an earlier URL.
 */
const documentResponse = extract((state) => {
  const entry = state.window.performance.getEntriesByType("navigation")[0];
  if (!(entry instanceof PerformanceNavigationTiming)) {
    return null;
  }
  const loaded = new URL(entry.name);
  const current = state.window.location;
  return loaded.pathname === current.pathname && loaded.search === current.search
    ? { status: entry.responseStatus, path: loaded.pathname }
    : null;
});

/** The uncaught exceptions since the previous action, as text, with the origins of their scripts. */
const exceptions = extract((state) =>
  state.errors.uncaughtExceptions.map((exception) => ({
    text: `${exception.text} ${(exception.remote_object?.description ?? "").split("\n")[0] ?? ""}`,
    origins: [exception.url ?? "", ...(exception.stacktrace ?? []).map((frame) => frame.url)].map(
      originOf,
    ),
  })),
);

/** The `console.error` calls since the previous action, as text, with the origins of their scripts. */
const consoleErrors = extract((state) =>
  state.console
    .filter((entry) => entry.level === "error")
    .map((entry) => ({
      text: entry.args
        .map((argument) => (typeof argument === "string" ? argument : JSON.stringify(argument)))
        .join(" ")
        .slice(0, 500),
      origins: (entry.stackTrace ?? []).map((frame) => originOf(frame.url)),
    })),
);

/** The texts of the uncaught exceptions that count for the website. */
const siteExceptions = (): ReadonlyArray<string> =>
  exceptions.current
    .filter(({ origins }) => isSiteError(origins, siteOrigin))
    .map(({ text }) => text);

/** The number of fields that show an error state (`aria-invalid="true"`). */
const invalidFieldCount = extract(
  (state) => state.document.querySelectorAll('[aria-invalid="true"]').length,
);

/**
 * The page width in CSS pixels beyond the viewport, and the deepest element that sticks out:
 * its box ends past the viewport, or its text overflows its own box. `0` and `null` when the
 * page fits.
 */
const horizontalOverflow = extract((state) => {
  const root = state.document.documentElement;
  const overflow = root.scrollWidth - root.clientWidth;
  // During a view transition, the overlay of the transition covers the viewport with the
  // scrollbar. With a classic scrollbar (Linux, Windows), the page is then wider by the width of
  // the scrollbar. The theme toggle starts such a transition. The next state after the
  // transition shows a real overflow.
  // The browser shows the RSS feed as plain text with long lines. The layout of that view is not
  // part of the website.
  if (
    overflow <= 1 ||
    state.document.contentType !== "text/html" ||
    state.document.activeViewTransition !== null
  ) {
    return { overflow: 0, culprit: null };
  }
  const culprit = [...state.document.querySelectorAll("body *")]
    .filter(
      (element) =>
        element.getBoundingClientRect().right > root.clientWidth + 1 ||
        (element.scrollWidth > element.clientWidth + 1 &&
          state.window.getComputedStyle(element).overflowX === "visible" &&
          element.getBoundingClientRect().left + element.scrollWidth > root.clientWidth + 1),
    )
    .at(-1);
  return {
    overflow,
    culprit:
      culprit === undefined
        ? null
        : `${culprit.tagName.toLowerCase()}${culprit.id === "" ? "" : `#${culprit.id}`}.${[...culprit.classList].join(".")}`,
  };
});

/** The theme attributes of `<html>` and the color scheme of the browser. */
const theme = extract((state) => ({
  choice: state.document.documentElement.getAttribute("data-theme-choice"),
  resolved: state.document.documentElement.getAttribute("data-theme"),
  pending: state.document.documentElement.getAttribute("data-theme-pending"),
  prefersDark: state.window.matchMedia("(prefers-color-scheme: dark)").matches,
}));

/** The language of the document, its locale path segment and its title. */
const documentFacts = extract((state) => ({
  lang: state.document.documentElement.lang,
  pathLocale: /^\/(en|nl)(\/|$)/.exec(state.window.location.pathname)?.[1] ?? null,
  title: state.document.title.trim(),
}));

/**
 * Text nodes outside code that show a value that the code failed to format: `[object Object]`,
 * `NaN` or `Infinity` in any text, or a text node that is only `undefined` or `null`. Prose
 * such as "the value is undefined" is not a leak.
 */
const formattingLeaks = extract((state) => {
  const walker = state.document.createTreeWalker(state.document.body, NodeFilter.SHOW_TEXT);
  const leaks: Array<string> = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    const parent = node.parentElement;
    if (
      parent !== null &&
      parent.closest("code, pre, script, style, textarea, noscript") === null &&
      (/\bNaN\b|\[object Object\]|\bInfinity\b/.test(text) ||
        /^(undefined|null)$/.test(text.trim()))
    ) {
      leaks.push(text.trim().slice(0, 120));
    }
  }
  return leaks;
});

/** SVG attributes, such as the points of a radar chart, that hold `NaN` or `Infinity`. */
const brokenSvgAttributes = extract((state) => {
  const broken: Array<string> = [];
  for (const element of state.document.querySelectorAll("svg, svg *")) {
    for (const attribute of element.attributes) {
      if (/NaN|Infinity/.test(attribute.value)) {
        broken.push(`${element.tagName}[${attribute.name}="${attribute.value.slice(0, 80)}"]`);
      }
    }
  }
  return broken;
});

/**
 * Fields with an error state whose error text is missing or empty. The error text is a described
 * element with `role="alert"` (`FormError` of the design system), not the helper text.
 */
const undescribedInvalidFields = extract((state) =>
  [...state.document.querySelectorAll('[aria-invalid="true"]')]
    .filter((field) => {
      const ids = (field.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
      return !ids.some((id) => {
        const description = state.document.getElementById(id);
        return (
          description?.getAttribute("role") === "alert" &&
          (description.textContent ?? "").trim().length > 0
        );
      });
    })
    .map((field) => field.getAttribute("name") ?? field.id),
);

/** Visible images that finished loading without image data. */
const brokenImages = extract((state) =>
  [...state.document.images]
    .filter(
      (image) =>
        image.getAttribute("src") !== null &&
        image.complete &&
        image.naturalWidth === 0 &&
        image.checkVisibility(),
    )
    .map((image) => image.currentSrc.slice(0, 120)),
);

/** Ids that more than one element of the document holds. */
const duplicateIds = extract((state) => {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const element of state.document.querySelectorAll("[id]")) {
    if (seen.has(element.id)) {
      duplicates.add(element.id);
    }
    seen.add(element.id);
  }
  return [...duplicates];
});

/** The number of `<main>` landmarks and of `<h1>` headings. */
const landmarks = extract((state) => ({
  main: state.document.querySelectorAll("main").length,
  h1: state.document.querySelectorAll("h1").length,
}));

// Properties.

/**
 * The first page is a page of the website. This property also stores the origin of that page for
 * `elsewhere` and `isSiteError`.
 */
export const startsOnSite = now(() => {
  siteOrigin = pageOrigin.current;
  return siteOrigin !== null;
});

/**
 * No uncaught exception, as the default property of Bombadil. A rejected promise has its own
 * property (`noUnhandledPromiseRejections`).
 */
export const noUncaughtExceptions = always(() =>
  siteExceptions().every(
    (text) => !text.startsWith("Uncaught") || text.startsWith("Uncaught (in promise)"),
  ),
);

/** No unhandled promise rejection, as the default property of Bombadil. */
export const noUnhandledPromiseRejections = always(() =>
  siteExceptions().every((text) => !text.startsWith("Uncaught (in promise)")),
);

/** No `console.error` call, as the default property of Bombadil. */
export const noConsoleErrors = always(() =>
  consoleErrors.current.every(({ origins }) => !isSiteError(origins, siteOrigin)),
);

/**
 * No page answers with a status of 400 or more, except:
 * - `422`, the answer to a refused form, with at least one field error;
 * - `429` on a scan, compare, tool or site audit page, or on the API that the developers page
 *   links to: the rate limits of the scan API, the tools, the audit checkout and the API;
 * - `404` of the scan path without a domain. The nav scan form goes there for an input without
 *   a host (`scanPath` of `apps/web/src/shell/page-nav.ts`).
 */
export const noUnexpectedHttpStatus = always(() => {
  const response = documentResponse.current;
  if (elsewhere() || response === null || response.status < 400) {
    return true;
  }
  if (response.status === 429) {
    return /^(\/(en|nl)\/(scan|compare|tools|audits)|\/api)(\/|$)/.test(response.path);
  }
  if (response.status === 404) {
    return /^\/(en|nl)\/scan\/?$/.test(response.path);
  }
  return response.status === 422 && invalidFieldCount.current > 0;
});

/** No page is wider than the viewport. The lane runs at a phone and at a desktop viewport. */
export const noHorizontalOverflow = always(
  () => elsewhere() || horizontalOverflow.current.overflow === 0,
);

/**
 * The page theme is light or dark. A light or dark choice sets that theme, and the system
 * choice follows the color scheme of the browser.
 */
export const themeFollowsChoice = always(() => {
  const { choice, resolved, prefersDark } = theme.current;
  // Each page of a locale has the theme script; another HTML page, such as an error page of the
  // browser, has no theme.
  if (elsewhere() || !isHtml.current || documentFacts.current.pathLocale === null) {
    return true;
  }
  if (choice === "system") {
    return resolved === (prefersDark ? "dark" : "light");
  }
  return (choice === "light" || choice === "dark") && resolved === choice;
});

/**
 * Only a theme control changes the theme choice: a click on a control with "theme" or "thema" in
 * its name, or a key press on the focused control. A navigation, a reload or another click keeps
 * the choice. When the update of a theme control is still pending in the state after the control,
 * the choice can change to that pending choice one action later.
 */
const themeInteraction = (action: Action | null): boolean => {
  if (action === null || typeof action !== "object") {
    return false;
  }
  if ("PressKey" in action) {
    return true;
  }
  if (!("Click" in action)) {
    return false;
  }
  // The type names the field `accessibleName`, but the recorded action of Bombadil 0.8 has
  // `accessible_name`.
  const fingerprint = action.Click.fingerprint;
  const name: unknown =
    fingerprint.accessibleName ?? Reflect.get(fingerprint, "accessible_name") ?? "";
  return typeof name === "string" && /theme|thema/i.test(name);
};

export const themeChoiceIsStable = always(
  now(() => {
    const before = elsewhere() ? null : theme.current.choice;
    // A theme control sets the choice in the update of its view transition. The browser runs
    // that update in a later frame, so the state after the click can still show the old choice,
    // with the new choice in `data-theme-pending`. Then only that choice may show in the state
    // after the next action.
    const pending = themeInteraction(lastAction.current) ? theme.current.pending : null;
    return next(() => {
      const after = elsewhere() ? null : theme.current.choice;
      return (
        before === null ||
        after === null ||
        after === before ||
        (pending !== null && after === pending) ||
        themeInteraction(lastAction.current)
      );
    });
  }),
);

/** Each HTML page has a title, and its language matches the locale of its path. */
export const documentHasTitleAndLanguage = always(() => {
  if (elsewhere() || !isHtml.current) {
    return true;
  }
  const { lang, pathLocale, title } = documentFacts.current;
  return (
    title !== "" && (lang === "en" || lang === "nl") && (pathLocale === null || lang === pathLocale)
  );
});

/** No text shows a value that the code failed to format (`formattingLeaks`). */
export const noFormattingLeaks = always(() => elsewhere() || formattingLeaks.current.length === 0);

/** No chart draws a shape from a `NaN` or `Infinity` coordinate. */
export const noBrokenChartGeometry = always(
  () => elsewhere() || brokenSvgAttributes.current.length === 0,
);

/** Each field with an error state points at a non-empty error text. */
export const invalidFieldsHaveErrorText = always(
  () => elsewhere() || undescribedInvalidFields.current.length === 0,
);

/** The time in milliseconds that a broken image can stay on the page. */
const BROKEN_IMAGE_MS = 1000;

/**
 * Bombadil opens a page of another origin before the time of the broken image ends. The load of that
 * page can take longer than that time, and `within` then fails in its first state. Each state of the
 * website before it must be inside the time.
 */
const leavesInTime = (since: number): Formula =>
  next(
    () =>
      elsewhere() || now(() => time.current - since <= BROKEN_IMAGE_MS).and(leavesInTime(since)),
  );

/**
 * No broken image stays on the page. A favicon that fails shows for one frame, until its error
 * handler shows the initial instead, so the property allows one second.
 */
export const noBrokenImages = always(
  now(() => !elsewhere() && brokenImages.current.length > 0).implies(
    now(() =>
      eventually(() => elsewhere() || brokenImages.current.length === 0)
        .within(BROKEN_IMAGE_MS / 1000, "seconds")
        .or(leavesInTime(time.current)),
    ),
  ),
);

/** No two elements share an id, so each label and description points at one element. */
export const idsAreUnique = always(() => elsewhere() || duplicateIds.current.length === 0);

/** Each HTML page has one `<main>` landmark and one `<h1>`. */
export const oneMainAndHeading = always(
  () =>
    elsewhere() || !isHtml.current || (landmarks.current.main === 1 && landmarks.current.h1 === 1),
);

// Actions.

/** The URL fields that are on the page: scan, nav scan, compare and site audit fields. */
const urlFieldCount = extract(
  (state) =>
    [...state.document.querySelectorAll("input[data-url-input], input[type=url]")].filter((field) =>
      field.checkVisibility(),
    ).length,
);

const focusedUrlField = extract(
  (state) =>
    state.document.activeElement?.matches("input[data-url-input], input[type=url]") ?? false,
);

/**
 * Fills a visible URL field with a value and submits its form, as a person who types a
 * value and presses Enter.
 */
const submitUrl = registerCustomAction(
  "submitUrl",
  async (document, _window, index: number, value: string): Promise<void> => {
    const fields = [...document.querySelectorAll("input[data-url-input], input[type=url]")].filter(
      (field) => field instanceof HTMLInputElement && field.checkVisibility(),
    );
    const field = fields[index % Math.max(fields.length, 1)];
    if (field instanceof HTMLInputElement) {
      field.focus();
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.form?.requestSubmit();
    }
  },
);

/** Opens a page by its path, as a person who follows a link from elsewhere. */
const visit = registerCustomAction(
  "visit",
  async (_document, window, path: string): Promise<void> => {
    window.location.assign(path);
  },
);

/** A Rust regular expression that matches exactly `text`. */
const literal = (text: string): string => text.replace(/[\\.+*?()|[\]{}^$#&\-~]/g, "\\$&");

const urlFieldActions = weighted([
  [
    1,
    actions(() =>
      urlFieldCount.current === 0
        ? []
        : URL_FIELD_VALUES.flatMap((value) =>
            Array.from({ length: urlFieldCount.current }, (_, index) => submitUrl(index, value)),
          ),
    ),
  ],
  [
    1,
    actions(() =>
      focusedUrlField.current
        ? URL_FIELD_VALUES.map((value) => ({ TypeText: { text: { Regexp: literal(value) } } }))
        : [],
    ),
  ],
]);

const visits = actions(() => DEEP_LINKS.map((path) => visit(path)));

/** The texts of the visible labels of a `<select>`. */
const selectLabels = extract((state) =>
  [...state.document.querySelectorAll("label")]
    .filter((label) => label.control instanceof HTMLSelectElement && label.checkVisibility())
    .map((label) => (label.textContent ?? "").trim()),
);

/** A text field of a fingerprint. The recorded fingerprint of Bombadil 0.8 uses snake case. */
const fingerprintText = (fingerprint: object, camel: string, snake: string): string => {
  const value: unknown = Reflect.get(fingerprint, camel) ?? Reflect.get(fingerprint, snake);
  return typeof value === "string" ? value.trim() : "";
};

/**
 * True for a click that opens the native popup of a `<select>`: a click on the select or on its
 * label. Bombadil cannot pick an option in the popup, and on Linux the headless shell stopped
 * with "previous begin frame still pending" after such a click. `chooseOption` sets the value.
 */
const opensSelect = (fingerprint: object): boolean => {
  const tag = fingerprintText(fingerprint, "tag", "tag");
  return (
    tag === "select" ||
    (tag === "label" &&
      selectLabels.current.includes(fingerprintText(fingerprint, "textContent", "text_content")))
  );
};

/**
 * The default clicks, without the links to the seeded rankings rows (`isSeededRankingLink`)
 * and without the clicks that open a select (`opensSelect`).
 */
const pageClicks = clicks.filter(
  (action) =>
    !(
      isAction(action, "Click") &&
      (isSeededRankingLink(action.Click.fingerprint.href) || opensSelect(action.Click.fingerprint))
    ),
);

/** The number of options of each visible `<select>`, in document order. */
const selectOptionCounts = extract((state) =>
  [...state.document.querySelectorAll("select")]
    .filter((select) => !select.disabled && select.checkVisibility())
    .map((select) => select.options.length),
);

/** Sets the value of a visible select to one of its options, as a person who picks it. */
const chooseOption = registerCustomAction(
  "chooseOption",
  async (document, _window, index: number, option: number): Promise<void> => {
    const select = [...document.querySelectorAll("select")].filter(
      (element) => !element.disabled && element.checkVisibility(),
    )[index];
    if (select !== undefined) {
      select.selectedIndex = option;
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
  },
);

const selectChoices = actions(() =>
  selectOptionCounts.current.flatMap((count, index) =>
    Array.from({ length: count }, (_, option) => chooseOption(index, option)),
  ),
);

export const exploration = weighted([
  [100, pageClicks],
  [30, inputs],
  [25, urlFieldActions],
  [10, selectChoices],
  [30, scroll],
  [10, navigation],
  [8, visits],
  [1, waitOnce],
]);
