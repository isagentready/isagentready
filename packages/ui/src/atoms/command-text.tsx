import { Fragment, type ReactElement } from "react";

/** The parts that stay on one line: a word, the origin of a URL, or a part of a path. */
const partsOf = (word: string): ReadonlyArray<string> =>
  word.match(/[a-z]+:\/\/[^/]+\/?|[^/]*\/+|[^/]+/gu) ?? [];

/**
 * The text of a command that wraps. A browser can break a line after a hyphen, so a package name
 * such as "isagentready-mcp" ends up on two lines. Here a line breaks only at a space or after a
 * slash. A part that is wider than the box still breaks.
 */
export const CommandText = ({ command }: { readonly command: string }): ReactElement => (
  <>
    {command.split(" ").map((word, index) => (
      <Fragment key={index}>
        {index > 0 && " "}
        {partsOf(word).map((part, position) => (
          <span key={position} className="inline-block max-w-full wrap-anywhere">
            {part}
          </span>
        ))}
      </Fragment>
    ))}
  </>
);
