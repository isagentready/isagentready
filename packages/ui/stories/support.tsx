/**
 * Helpers of the stories. Each story renders one variation group of the Phoenix story with the
 * same name, so the parity test can compare the two. `group` is the index of that group.
 */
import type { CSSProperties, ReactElement, ReactNode } from "react";

export type PhoenixStory = {
  readonly name?: string;
  readonly render: () => ReactElement;
  readonly parameters: { readonly phoenix: { readonly group: number } };
};

/** A story that renders Phoenix variation group `index`. */
export const group = (index: number, render: () => ReactElement, name?: string): PhoenixStory => ({
  ...(name === undefined ? {} : { name }),
  render,
  parameters: { phoenix: { group: index } },
});

/** Wraps each variation in the template of a Phoenix story. */
export const Template = ({
  className,
  style,
  children,
}: {
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly children: ReactNode;
}): ReactElement => (
  <div className={className} style={style}>
    {children}
  </div>
);
