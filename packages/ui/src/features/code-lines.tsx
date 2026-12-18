import type { HTMLAttributes, ReactElement } from "react";
import { cx } from "../lib/cx.ts";

export type CodeLinesProps = Omit<HTMLAttributes<HTMLPreElement>, "className" | "children"> & {
  /** The text, one rule or statement per line. */
  readonly code: string;
  /** The first line as a comment, for example the file and the domain. */
  readonly title?: string | null | undefined;
  readonly className?: string | undefined;
};

/** The color of the name of a robots.txt rule on the dark panel. */
const ruleTones: Readonly<Record<string, string>> = {
  "user-agent": "text-[#7de3c9]",
  allow: "text-[#5ee0b4]",
  disallow: "text-[#f58a7c]",
};

const Line = ({ text }: { readonly text: string }): ReactElement => {
  if (text.trimStart().startsWith("#")) return <span className="text-[#8a909c]">{text}</span>;
  const colon = text.indexOf(":");
  const tone = colon === -1 ? undefined : ruleTones[text.slice(0, colon).trim().toLowerCase()];
  return tone === undefined ? (
    <>{text}</>
  ) : (
    <>
      <span className={tone}>{text.slice(0, colon + 1)}</span>
      {text.slice(colon + 1)}
    </>
  );
};

/** A short text on the dark code panel. It colors the names of robots.txt rules. */
export const CodeLines = ({ code, title, className, ...rest }: CodeLinesProps): ReactElement => {
  const lines = code.replace(/\n+$/, "").split("\n");
  return (
    <pre
      tabIndex={0}
      className={cx(
        "w-full overflow-x-auto rounded-[14px] font-mono leading-[170%] text-[#e8e9ec] focus-visible:outline-2 focus-visible:outline-focus-ring",
        className,
      )}
      {...rest}
    >
      <code>
        {title !== null && title !== undefined && (
          <span className="block text-[#8a909c]">{`# ${title}`}</span>
        )}
        {lines.map((line, index) => (
          <span key={`${index}-${line}`} className="block min-h-[1lh]">
            <Line text={line} />
          </span>
        ))}
      </code>
    </pre>
  );
};
