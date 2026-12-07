import type { ComponentPropsWithoutRef, FocusEvent, ReactElement } from "react";

const focusableSelector =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The focusable elements of the container, without the two sentinels. */
const focusables = (container: Element): ReadonlyArray<HTMLElement> =>
  [...container.querySelectorAll<HTMLElement>(focusableSelector)].filter(
    (element) => element.id !== `${container.id}-start` && element.id !== `${container.id}-end`,
  );

/**
 * A container that keeps the keyboard focus inside. Like the Phoenix `focus_wrap`, a sentinel at
 * each end moves the focus to the other end.
 */
export const FocusWrap = ({
  id,
  children,
  ...rest
}: ComponentPropsWithoutRef<"div"> & { readonly id: string }): ReactElement => {
  const wrap =
    (toLast: boolean) =>
    (event: FocusEvent<HTMLDivElement>): void => {
      const container = event.currentTarget.parentElement;
      const targets = container === null ? [] : focusables(container);
      (toLast ? targets.at(-1) : targets[0])?.focus();
    };
  return (
    <div id={id} {...rest}>
      <div id={`${id}-start`} tabIndex={0} aria-hidden="true" onFocus={wrap(true)} />
      {children}
      <div id={`${id}-end`} tabIndex={0} aria-hidden="true" onFocus={wrap(false)} />
    </div>
  );
};
