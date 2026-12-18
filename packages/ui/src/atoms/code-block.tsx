import { m } from "@isagentready/i18n";
import { useEffect, useId, useRef, type ComponentPropsWithoutRef, type ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { highlight } from "../lib/highlight.ts";
import type { HighlightLanguage } from "../lib/highlight-languages.ts";
import type { SnippetId } from "../lib/usage-events.ts";
import { CopyButton } from "./copy-button.tsx";
import { Eyebrow } from "./eyebrow.tsx";

export type CodeBlockProps = Omit<
  ComponentPropsWithoutRef<"div">,
  "className" | "children" | "title"
> & {
  readonly code: string;
  readonly language?: HighlightLanguage | undefined;
  /** An optional header, for example a file name. */
  readonly title?: string | null | undefined;
  /** Shows the language next to the title. A caller whose title names the kind hides it. */
  readonly showLanguage?: boolean | undefined;
  /** Wraps long lines instead of clipping behind horizontal scroll. */
  readonly wrap?: boolean | undefined;
  /** Shows the copy action as a word, not as an icon. */
  readonly copyWithText?: boolean | undefined;
  /** The usage id of the copy button. The default is `code-<language>`. */
  readonly snippet?: SnippetId | undefined;
  readonly className?: string | undefined;
};

const syncOverflow = (pre: HTMLPreElement, body: HTMLDivElement): void => {
  const scrollable = pre.scrollWidth > pre.clientWidth + 1;
  const overflowLeft = scrollable && pre.scrollLeft > 1;
  const overflowRight = scrollable && pre.scrollLeft + pre.clientWidth < pre.scrollWidth - 1;
  body.dataset["overflowLeft"] = overflowLeft ? "true" : "false";
  body.dataset["overflowRight"] = overflowRight ? "true" : "false";
};

/** A code block with syntax highlighting and a copy button. */
export const CodeBlock = ({
  code,
  language = "elixir",
  title,
  showLanguage = true,
  wrap = false,
  copyWithText = false,
  snippet,
  className,
  ...rest
}: CodeBlockProps): ReactElement => {
  const trimmed = code.trim();
  const groupPrefix = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const preRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    const pre = preRef.current;
    const body = bodyRef.current;
    if (body === null) {
      return undefined;
    }
    if (wrap || pre === null) {
      body.dataset["overflowLeft"] = "false";
      body.dataset["overflowRight"] = "false";
      return undefined;
    }
    const update = (): void => syncOverflow(pre, body);
    update();
    pre.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
    observer?.observe(pre);
    return () => {
      pre.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [trimmed, wrap]);

  return (
    <div
      className={cx(
        "code-block group relative mb-6 overflow-hidden rounded-box border border-base-content/10 bg-base-200",
        className,
      )}
      {...rest}
    >
      {title !== undefined && title !== null && (
        <div className="flex items-center gap-2 border-b border-base-content/8 px-5 py-2.5 font-mono text-xs text-base-content/65">
          <span className="ph-file-code size-4 shrink-0" />
          <span className="truncate">{title}</span>
          {showLanguage && (
            <Eyebrow as="span" tone="inherit" className="ml-auto">
              {language}
            </Eyebrow>
          )}
        </div>
      )}
      <div ref={bodyRef} className="code-block-body relative">
        <CopyButton
          text={trimmed}
          label={m.default_copy_code_a9f41d53()}
          snippet={snippet ?? `code-${language}`}
          size="sm"
          withText={copyWithText}
          className="code-block-copy absolute right-2.5 bottom-2.5 z-10"
        />
        <pre
          ref={preRef}
          tabIndex={wrap ? undefined : 0}
          className={cx(
            "highlight",
            !wrap &&
              "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring",
            wrap && "whitespace-pre-wrap break-words",
          )}
          data-language={language}
        >
          <code className={`language-${language}`}>
            {highlight(trimmed, language).map((token, index) =>
              token.kind === null ? (
                token.text
              ) : (
                <span
                  key={index}
                  className={token.kind}
                  data-group-id={
                    token.group === undefined ? undefined : `${groupPrefix}-${token.group}`
                  }
                >
                  {token.text}
                </span>
              ),
            )}
          </code>
        </pre>
      </div>
    </div>
  );
};
