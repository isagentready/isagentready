/**
 * The differences between the Phoenix output and the React output that the port accepts.
 * Each entry has the reason. The pull request of the port lists them.
 *
 * - `phoenix` rewrites the Phoenix output before the comparison. The rest of the group must match.
 * - Without `phoenix`, the group is not compared. The test then checks that the group still
 *   differs, so a fix removes the entry.
 */
import { countText } from "../src/hooks/count-up.ts";

/** The value of an attribute of an HTML start tag, or `undefined`. */
const attribute = (tag: string, name: string): string | undefined =>
  new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];

type KnownDifference = {
  /** The story, or `*` for each story. */
  readonly story: string;
  readonly group: number | "all";
  readonly reason: string;
  readonly phoenix?: (html: string) => string;
};

const paperDesign =
  "The Paper design of December 2026 replaces the markup. The tests of the component and of its pages cover it.";

/** The stories that the Paper design replaces, with the groups that differ from Phoenix. */
const redesigned: ReadonlyArray<readonly [string, KnownDifference["group"]]> = [
  ["actions/button", "all"],
  ["atoms/letter_grade", "all"],
  ["atoms/scan_progress", "all"],
  ["atoms/tabs", 2],
  ["blog_card", "all"],
  ["cards/stat_card", "all"],
  ["category_score_chip", "all"],
  ["compositions/dashboard", "all"],
  ["dev_tools_card", "all"],
  ["features/category_section", "all"],
  ["features/checkpoint_row", "all"],
  ["features/empty_state", 0],
  ["features/empty_state", 2],
  ["features/hero", 0],
  ["features/hero", 2],
  ["features/hero", 3],
  ["features/scan_form", "all"],
  ["features/training_exposure_panel", "all"],
  ["monitoring/existing_run", "all"],
  ["monitoring/first_check_pending", "all"],
  ["monitoring/workspace_sign_in", "all"],
  ["page/app_nav", "all"],
  ["page/footer", "all"],
  ["ranking_row", "all"],
  ["skill_install_card", "all"],
];

export const knownDifferences: ReadonlyArray<KnownDifference> = [
  ...redesigned.map(([story, group]): KnownDifference => ({ story, group, reason: paperDesign })),
  {
    story: "*",
    group: "all",
    reason:
      "The Phoenix chart stories give the Agent Protocols item the color name `api`. The chart color table has no `api` entry, so the browser painted the item black (#164). The stories now use `protocols`.",
    phoenix: (html) =>
      html.replaceAll(
        "&quot;color&quot;:&quot;api&quot;",
        "&quot;color&quot;:&quot;protocols&quot;",
      ),
  },
  {
    story: "*",
    group: "all",
    reason:
      "A coral, teal, cyan or gold card names its fill in `data-card-fill`. The charts in the card read it and draw in ink, because no palette color has 3:1 contrast on these fills. Phoenix has no such attribute.",
    phoenix: (html) =>
      html.replaceAll(
        /<([a-z]+)\b(?=[^>]*\sdata-theme="light")(?=[^>]*\sclass="(?:[^"]*\s)?bg-card-(coral|teal|cyan|gold)[\s"])([^>]*)>/g,
        '<$1$3 data-card-fill="$2">',
      ),
  },
  {
    story: "*",
    group: "all",
    reason:
      'Phoenix renders `src=""` on a hidden favicon image (company badge, URL input). React does not render an empty `src`. The browser makes no request in both cases, and the behaviour sets `src` on mount.',
    phoenix: (html) => html.replaceAll(/(<img[^>]*?) src(?:="")?(?=[\s>])/g, "$1"),
  },
  {
    story: "*",
    group: "all",
    reason:
      'Phoenix renders `style=""` when a conditional style is false (category score chip). React does not render an empty `style`. Both give the element no inline style.',
    phoenix: (html) => html.replaceAll(/(<[^>]*?) style(?:="")?(?=[\s>])/g, "$1"),
  },
  {
    story: "*",
    group: "all",
    reason:
      "Phoenix renders the start value (`data-from`) of a count-up stat card, because its first HTML is a LiveView render with JavaScript. React renders the final text (`countText`), so a page without JavaScript and a crawler read the real value. The animation still starts at `data-from`.",
    phoenix: (html) =>
      html.replaceAll(
        /(<[^>]*\sdata-to="(\d+)"[^>]*>)(\s*<span data-count-value(?:="")?>)[^<]*(<\/span>)/g,
        (_match, tag: string, to: string, open: string, close: string) =>
          `${tag}${open}${countText(Number(to), {
            format: attribute(tag, "data-format"),
            prefix: attribute(tag, "data-prefix"),
            suffix: attribute(tag, "data-suffix"),
          })}${close}`,
      ),
  },
  {
    story: "*",
    group: "all",
    reason:
      "The heading font is Archivo since 2026-12-07 (plan `ui-improvements-2026-12`, item 6). Scores and grades use weight 800 through `text-score`, so a class string with `text-score` has no weight utility. The heading font has no weight 900, so `font-black` became `font-extrabold`.",
    phoenix: (html) =>
      html.replaceAll(/class="([^"]*)"/g, (match, value: string) => {
        const classes = value.split(/\s+/).filter((name) => name !== "");
        const score = classes.includes("text-score");
        const next = classes.flatMap((name) => {
          if (score && (name === "font-bold" || name === "font-semibold")) {
            return [];
          }
          if (name === "font-black" && classes.includes("font-display")) {
            return ["font-extrabold"];
          }
          return [name];
        });
        // Leave an unchanged attribute as it is, so the rewrites of other entries still match.
        return next.join(" ") === classes.join(" ") ? match : `class="${next.join(" ")}"`;
      }),
  },
  {
    story: "prose/default",
    group: "all",
    reason:
      "The article headings set their weight through `text-editorial-heading` (Archivo 700) only. Phoenix adds `font-bold` to the `h2` and `font-semibold` to the `h3`. Archivo has no weight 600, so the browser drew the `h3` at 700 in both.",
    phoenix: (html) =>
      html
        .replaceAll(
          'class="text-editorial-heading text-2xl font-bold mt-10',
          'class="text-editorial-heading text-2xl mt-10',
        )
        .replaceAll(
          'class="text-editorial-heading text-xl font-semibold mt-8',
          'class="text-editorial-heading text-xl mt-8',
        ),
  },
  {
    story: "prose/default",
    group: "all",
    reason:
      "Inline code wraps anywhere: a long URL or path without a break opportunity made the page wider than a phone (`inline-code-wrap.test.tsx`).",
    phoenix: (html) =>
      html.replaceAll(
        "bg-base-content/8 px-1.5 py-0.5 rounded text-[0.875em]",
        "bg-base-content/8 px-1.5 py-0.5 rounded text-[0.875em] wrap-anywhere",
      ),
  },
  {
    story: "result_summary_card",
    group: "all",
    reason:
      "The large score of the result summary card uses `text-score` (Archivo 800) instead of `font-display font-bold` (700), as each score figure does since 2026-12-07.",
    phoenix: (html) =>
      html.replaceAll(
        'class="font-display mt-1 text-4xl font-bold ',
        'class="text-score mt-1 text-4xl ',
      ),
  },
  {
    story: "atoms/code_block",
    group: 0,
    reason:
      "Makeup splits a single-quoted HTML attribute value at each space and lexes HEEx expressions as Elixir. The React lexer keeps a single-quoted value as one string. The HEEx and HTML examples of the story use single quotes. The Elixir and plain examples match.",
  },
  {
    story: "*",
    group: "all",
    reason:
      "CodeBlock borders the card, wraps the copy button and pre in .code-block-body for overflow fade cues, and makes non-wrapped pre elements keyboard-scrollable with tabIndex=0.",
    phoenix: (html) =>
      html
        .replaceAll(
          "code-block group relative mb-6 overflow-hidden rounded-box bg-base-200",
          "code-block group relative mb-6 overflow-hidden rounded-box border border-base-content/10 bg-base-200",
        )
        .replaceAll(
          /(<button\b[^>]*code-block-copy[^>]*>[\s\S]*?<\/button>\s*<pre\b[^>]*class="highlight"[^>]*>[\s\S]*?<\/pre>)/g,
          (block) =>
            `<div class="code-block-body relative">${block
              .replace(
                "code-block-copy absolute right-2.5 bottom-2.5",
                "code-block-copy absolute right-2.5 bottom-2.5 z-10",
              )
              .replace(
                '<pre class="highlight"',
                '<pre tabindex="0" class="highlight focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"',
              )}</div>`,
        ),
  },
  {
    story: "features/empty_state",
    group: "all",
    reason:
      "The description wraps anywhere: a typed domain with a label of 63 characters made the page wider than a phone (`empty-state-wrap.test.tsx`).",
    phoenix: (html) =>
      html.replaceAll(
        "text-sm text-base-content/65 max-w-sm mt-2 leading-relaxed",
        "text-sm text-base-content/65 max-w-sm mt-2 leading-relaxed wrap-anywhere",
      ),
  },
  {
    story: "features/stage_strip",
    group: 1,
    reason:
      "Neutral stage counts use text-base-content/65 instead of text-base-content/55 to meet 4.5:1 contrast in light theme.",
    phoenix: (html) => html.replaceAll("text-base-content/55", "text-base-content/65"),
  },
  {
    story: "*",
    group: "all",
    reason:
      "Every interactive component uses the single --color-focus-ring token without pulsing opacity, with rounded inset focus rings on linked card overlays and non-layout transitions on buttons and tabs.",
    phoenix: (html) =>
      html
        .replaceAll(
          "focus-visible:outline-primary/70 focus-visible:animate-focus-ring",
          "focus-visible:outline-focus-ring",
        )
        .replaceAll(
          "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-base-content/30",
          "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
        )
        .replaceAll("focus-visible:outline-primary/70", "focus-visible:outline-focus-ring")
        .replaceAll("focus-visible:outline-primary-content", "focus-visible:outline-focus-ring")
        .replaceAll("focus-visible:outline-primary", "focus-visible:outline-focus-ring")
        .replaceAll(
          "inline-flex items-center justify-center rounded-full transition-all duration-200 cursor-pointer",
          "inline-flex items-center justify-center rounded-full transition-colors duration-200 cursor-pointer",
        )
        .replaceAll(
          'class="absolute inset-0 z-10"',
          'class="absolute inset-0 z-10 rounded-[inherit] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"',
        )
        .replaceAll(
          "overflow-x-auto scrollbar-none gap-2",
          "overflow-x-auto scrollbar-none gap-2 p-1 -m-1",
        ),
  },
  {
    story: "*",
    group: "all",
    reason:
      "Tab buttons render a focus-visible ring using the focus-ring token (outset on pill tabs, inset inside overflow-x-auto containers), raise inactive tab and badge contrast to pass WCAG AA, and avoid transitioning outline width.",
    phoenix: (html) =>
      html
        .replaceAll(
          /(class="inline-flex items-center gap-2 shrink-0 cursor-pointer whitespace-nowrap) (transition-all duration-200[^"]*")/g,
          (_match, before: string, after: string) => {
            const offset =
              after.includes("bg-primary text-primary-content") ||
              after.includes("text-base-content/60 rounded-full hover:text-base-content")
                ? "focus-visible:outline-offset-2"
                : "focus-visible:-outline-offset-2";
            return `${before} focus-visible:outline-2 focus-visible:outline-focus-ring ${offset} ${after
              .replace("transition-all duration-200", "transition-colors duration-200")
              .replace(
                "text-base-content/60 rounded-full hover:text-base-content",
                "text-base-content/65 rounded-full hover:text-base-content",
              )
              .replace(
                "text-base-content/50 border-b-2 border-transparent",
                "text-base-content/65 border-b-2 border-transparent",
              )}`;
          },
        )
        .replaceAll(
          "bg-base-content/10 text-base-content/50",
          "bg-base-content/10 text-base-content/75",
        ),
  },
  {
    story: "actions/text_link",
    group: "all",
    reason:
      "Muted TextLink uses text-base-content/65 instead of /60 for 4.5:1 contrast on light surfaces.",
    phoenix: (html) =>
      html.replaceAll(
        "text-base-content/60 hover:text-base-content hover:underline",
        "text-base-content/65 hover:text-base-content hover:underline",
      ),
  },
  {
    story: "callout/note",
    group: "all",
    reason:
      "Callout renders a non-landmark div[role=note] and uses strong tone tokens for 4.5:1 label contrast.",
    phoenix: (html) =>
      html
        .replace("<aside ", '<div role="note" ')
        .replace("</aside>", "</div>")
        .replaceAll("text-info", "text-info-strong"),
  },
  {
    story: "callout/warning",
    group: "all",
    reason:
      "Callout renders a non-landmark div[role=note] and uses strong tone tokens for 4.5:1 label contrast.",
    phoenix: (html) =>
      html
        .replace("<aside ", '<div role="note" ')
        .replace("</aside>", "</div>")
        .replaceAll("text-warning", "text-warning-strong"),
  },
  {
    story: "atoms/pagination",
    group: "all",
    reason:
      "React pagination renders disabled arrows as disabled buttons with visible muted contrast, hides arrow icons from assistive technology, raises inactive text contrast to /65, adds focus-visible outlines on links and localizes page link aria-labels with the total page count.",
    phoenix: (html) =>
      html
        .replaceAll(/<nav\b[^>]*>[\s\S]*?<\/nav>/g, (nav) => {
          const numbers = [...nav.matchAll(/>\s*(\d+)\s*<\/(?:a|button|span)>/g)].map((match) =>
            Number(match[1]),
          );
          const total = numbers.length > 0 ? Math.max(...numbers) : 1;
          return nav.replaceAll(/aria-label="Page (\d+)"/g, `aria-label="Page $1 of ${total}"`);
        })
        .replaceAll(
          /<span\b[^>]*class="inline-flex items-center justify-center size-8 rounded-full text-base-content\/15 cursor-default"[^>]*aria-disabled="true"[^>]*aria-label="([^"]+)"[^>]*>([\s\S]*?)<\/span>/g,
          '<button type="button" disabled class="inline-flex items-center justify-center size-8 rounded-full text-base-content/40 cursor-not-allowed" aria-label="$1">$2</button>',
        )
        .replaceAll(
          /(<span\b[^>]*class="ph-caret-(?:left|right)-bold size-3\.5"[^>]*)>/g,
          '$1 aria-hidden="true">',
        )
        .replaceAll(
          "text-base-content/60 hover:text-base-content hover:bg-base-content/8 active:scale-95 transition-all duration-150",
          "text-base-content/65 hover:text-base-content hover:bg-base-content/8 active:scale-95 transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        )
        .replaceAll(
          "text-base-content/50 hover:text-base-content hover:bg-base-content/8 active:scale-90 transition-all duration-150",
          "text-base-content/65 hover:text-base-content hover:bg-base-content/8 active:scale-90 transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        )
        .replaceAll("text-base-content/30 select-none", "text-base-content/65 select-none"),
  },
  {
    story: "pill_nav/default",
    group: "all",
    reason:
      "React PillNav raises inactive pill contrast from /50 to /65 to meet the design system floor.",
    phoenix: (html) =>
      html.replaceAll(
        "text-base-content/50 hover:bg-base-content/[0.08] hover:text-base-content/70",
        "text-base-content/65 hover:bg-base-content/[0.08] hover:text-base-content/85",
      ),
  },
  {
    story: "*",
    group: "all",
    reason:
      "CommandBlock scrolls single-line commands horizontally with keyboard focus instead of breaking flags mid-word, and CtaCard sets min-w-0 on the action column to contain horizontal scrolling. The command panels of the platform cards also scroll with keyboard focus instead of clipping the end of a long command.",
    phoenix: (html) =>
      html
        .replaceAll(
          /(<(?:code|span)\b[^>]*?)class="font-mono (text-(?:xs|sm)) flex-1 min-w-0 truncate( text-base-content\/\d+)?( hidden)?\s*"/g,
          (_match, start: string, size: string, color = "", hidden = "") =>
            `${start}tabindex="0" class="font-mono ${size}${color} flex-1 min-w-0 overflow-x-auto whitespace-nowrap py-0.5 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring${hidden}"`,
        )
        .replaceAll(
          /(<code\b[^>]*?)class="font-mono text-sm flex-1 min-w-0 wrap-break-word"/g,
          '$1tabindex="0" class="font-mono text-xs sm:text-[0.8125rem] flex-1 min-w-0 overflow-x-auto whitespace-nowrap py-0.5 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"',
        )
        .replaceAll(
          'class="md:col-span-2 flex flex-col justify-center"',
          'class="md:col-span-2 min-w-0 flex flex-col justify-center"',
        ),
  },
  {
    story: "cta_card",
    group: "all",
    reason:
      "CtaCard has a second, inline layout for a page where another action must stay the strongest element. The section names its layout in `data-layout`. The split layout keeps the Phoenix markup.",
    phoenix: (html) =>
      html.replaceAll(/(<section\b[^>]*\bclass="relative\s*")/g, '$1 data-layout="split"'),
  },
  {
    story: "file_upload",
    group: "all",
    reason:
      "The helper text of a field uses `text-base-content/80`. Phoenix used `/50`, which axe measured at 3.36:1 on the light page background.",
    phoenix: (html) =>
      html.replaceAll(
        'class="text-sm text-base-content/50"',
        'class="text-sm text-base-content/80"',
      ),
  },
  {
    story: "*",
    group: "all",
    reason:
      "Each copy button has its own live region, directly after the button, with a default message for each result. Phoenix has a live region only in some groups, so a screen reader got no message from the other copy buttons. A visible error is hidden from a screen reader, because the live region has the same text.",
    phoenix: (html) =>
      html
        .replaceAll(/(<span data-copy-error="") role="alert"/g, '$1 aria-hidden="true"')
        .replaceAll(/<(span|p)\b(?=[^>]*\sdata-copy-status\b)[^>]*>\s*<\/\1>/g, "")
        .replaceAll(
          /(<button\b)(?=[^>]*\sdata-copy-text=)([^>]*>)([\s\S]*?<\/button>)/g,
          (_match, open: string, attributes: string, rest: string) =>
            `${open}${
              attributes.includes("data-copy-success")
                ? ""
                : ' data-copy-success="Copied" data-copy-failure="Could not copy"'
            }${attributes}${rest}<span data-copy-status="" role="status" aria-live="polite" class="sr-only"></span>`,
        ),
  },
];
