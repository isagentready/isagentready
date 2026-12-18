import { Fragment, type ReactElement, type ReactNode } from "react";

const SLOT = /\{\{(\w+)\}\}/u;

/** The text of a slot for `RichText`: the caller passes it as the value of a message parameter. */
export const slot = (name: string): string => `{{${name}}}`;

/**
 * A translated sentence with React nodes in it. Each `slot("name")` in the text becomes the node
 * with that name, so the order of the parts follows the language.
 */
export const RichText = ({
  text,
  nodes,
}: {
  readonly text: string;
  readonly nodes: Readonly<Record<string, ReactNode>>;
}): ReactElement => (
  <>
    {text.split(SLOT).map((part, index) =>
      // A split with one group gives the text at each even index and the slot name at each odd one.
      index % 2 === 0 ? part : <Fragment key={part}>{nodes[part]}</Fragment>,
    )}
  </>
);
