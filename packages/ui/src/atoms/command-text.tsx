import { Fragment, type ReactElement } from "react";

/** The parts that stay on one line: a word, the origin of a URL, or a part of a path. */
const partsOf = (word: string): ReadonlyArray<string> =>
  word.match(/[a-z]+:\/\/[^/]+\/?|[^/]*\/+|[^/]+/gu) ?? [];

/** A longer part, such as a long domain, can be wider than the box of a phone. */
const longestWhole = 26;

/**
 * The text of a command that wraps. A browser can break a line after a hyphen, so a package name
 * such as "isagentready-mcp" ends up on two lines. Here a line breaks only at a space or after a
 * slash. A long part can break at each character. The parts are inline, because the accessibility
 * tree adds a space between inline blocks.
 */
export const CommandText = ({ command }: { readonly command: string }): ReactElement => (
  <>
    {command.split(" ").map((word, index) => (
      <Fragment key={index}>
        {index > 0 && " "}
        {partsOf(word).map((part, position) => (
          <Fragment key={position}>
            {position > 0 && <wbr />}
            <span className={part.length > longestWhole ? "wrap-anywhere" : "whitespace-nowrap"}>
              {part}
            </span>
          </Fragment>
        ))}
      </Fragment>
    ))}
  </>
);
