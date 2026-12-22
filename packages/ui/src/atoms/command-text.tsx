import { Fragment, type ReactElement } from "react";

/** The parts of a word with a possible line break between them: the origin of a URL, or a part of a path. */
const partsOf = (word: string): ReadonlyArray<string> =>
  word.match(/[a-z]+:\/\/[^/]+\/?|[^/]*\/+|[^/]+/gu) ?? [];

/** The text of a part, with each sign such as a hyphen and the characters next to it apart. */
const signsOf = (part: string): ReadonlyArray<string> => part.split(/(\w?\W+\w?)/u);

/**
 * The text of a command that wraps. A browser can break a line after a hyphen, so a package name
 * such as "isagentready-mcp" ends up on two lines. Here a sign stays on one line with the
 * characters next to it, so a line breaks only at a space or after a slash. A part that is wider
 * than the box still breaks. All elements are inline, because the accessibility tree adds a space
 * between inline blocks.
 */
export const CommandText = ({ command }: { readonly command: string }): ReactElement => (
  <span className="wrap-anywhere">
    {command.split(" ").map((word, index) => (
      <Fragment key={index}>
        {index > 0 && " "}
        {partsOf(word).map((part, position) => (
          <Fragment key={position}>
            {position > 0 && <wbr />}
            {signsOf(part).map((text, order) =>
              /\W/u.test(text) ? (
                <span key={order} className="whitespace-nowrap">
                  {text}
                </span>
              ) : (
                text
              ),
            )}
          </Fragment>
        ))}
      </Fragment>
    ))}
  </span>
);
