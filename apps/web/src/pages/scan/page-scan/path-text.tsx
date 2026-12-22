/** The path of a page, which is text of a visitor. The view model bounds it and escapes it. */
import { Fragment, type ReactElement } from "react";

/**
 * A path with a line break opportunity after each slash. A segment breaks only when it is wider
 * than its line. The first slash stays on the line of the character after it.
 */
export const PathText = ({ path }: { readonly path: string }): ReactElement => {
  const [first = "", second = ""] = Array.from(path);
  const start = first === "/" ? `${first}${second}` : "";
  return (
    <span className="hyphens-none wrap-anywhere" translate="no">
      {start !== "" && <span className="whitespace-nowrap">{start}</span>}
      {path
        .slice(start.length)
        .split("/")
        .map((segment, index) => (
          // The segments of one path never change their order.
          <Fragment key={`${index}-${segment}`}>
            {index > 0 && "/"}
            {index > 0 && <wbr />}
            {segment}
          </Fragment>
        ))}
    </span>
  );
};
