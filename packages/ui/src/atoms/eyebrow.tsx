import type {
  HTMLAttributes,
  LabelHTMLAttributes,
  ReactElement,
  ReactNode,
  ThHTMLAttributes,
} from "react";
import { cx } from "../lib/cx.ts";

export type EyebrowTone = "subtle" | "muted" | "primary" | "success" | "error" | "inherit";

export type EyebrowProps = Omit<HTMLAttributes<HTMLElement>, "className" | "children"> &
  Pick<LabelHTMLAttributes<HTMLLabelElement>, "htmlFor"> &
  Pick<ThHTMLAttributes<HTMLTableCellElement>, "scope"> & {
    readonly as?: "p" | "span" | "div" | "dt" | "th" | "label" | "h2" | "h3" | "h4" | undefined;
    /** `subtle` (65%) and `muted` (80%) mute the surrounding text color. */
    readonly tone?: EyebrowTone | undefined;
    readonly className?: string | undefined;
    readonly children: ReactNode;
  };

const tones: Readonly<Record<EyebrowTone, string | null>> = {
  subtle: "text-current/65",
  muted: "text-current/80",
  primary: "text-primary",
  success: "text-success",
  error: "text-error",
  inherit: null,
};

/** The small uppercase label above a heading, a value, a field or a column. */
export const Eyebrow = ({
  as: Tag = "p",
  tone = "subtle",
  className,
  children,
  ...rest
}: EyebrowProps): ReactElement => (
  <Tag className={cx("text-label", tones[tone], className)} {...rest}>
    {children}
  </Tag>
);
