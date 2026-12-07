import type { ReactElement, ReactNode } from "react";
import { cx } from "../lib/cx.ts";

export type HeaderProps = {
  readonly subtitle?: ReactNode;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
};

const isPresent = (node: ReactNode): boolean =>
  node !== undefined && node !== null && node !== false;

/** A page header with a title, an optional subtitle and actions. */
export const Header = ({ subtitle, actions, children }: HeaderProps): ReactElement => (
  <header className={cx(isPresent(actions) && "flex items-center justify-between gap-6", "pb-4")}>
    <div>
      <h1 className="text-lg font-semibold leading-8">{children}</h1>
      {isPresent(subtitle) && <p className="text-sm text-base-content/70">{subtitle}</p>}
    </div>
    <div className="flex-none">{actions}</div>
  </header>
);
