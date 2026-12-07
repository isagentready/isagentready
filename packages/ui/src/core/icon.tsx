import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { cx } from "../lib/cx.ts";

export type IconProps = Omit<ComponentPropsWithoutRef<"span">, "children"> & {
  /** A Phosphor icon class with a weight suffix, for example `ph-check-bold`. */
  readonly name: string;
};

/** A Phosphor icon. The Tailwind plugin renders the icon as a CSS mask. */
export const Icon = ({ name, className = "size-4", ...rest }: IconProps): ReactElement => (
  <span className={cx(name, className)} {...rest} />
);
