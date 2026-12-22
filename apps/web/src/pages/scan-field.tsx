/**
 * The scan form in the two shapes of the content pages: a light field with square corners, and a
 * pill on a dark block. Both use the `ScanForm` of the design system and change only its sizes.
 */
import type { ReactElement } from "react";
import type { ScanOrigin } from "../shell/analytics.tsx";
import { ScanEntryForm } from "../slots/scan-entry.tsx";

type ScanFieldProps = {
  readonly locale: string;
  readonly origin: ScanOrigin;
  readonly placeholder: string;
  readonly buttonText: string;
  readonly id?: string | undefined;
  readonly toolName?: string | null | undefined;
  readonly toolDescription?: string | undefined;
  readonly className?: string | undefined;
};

/**
 * The selectors of the button start at the `div` of the field: the hint below the field has a text
 * button of its own.
 *
 * The scheme and the keyboard hint of the home page form do not fit in a small field.
 */
const withoutHints =
  "max-w-none [&>div>div>span[aria-hidden]:not(.ph-globe)]:!hidden [&_input]:sm:!ml-0";

const sizes = {
  md: [
    "[&>div]:sm:!h-14 [&>div]:sm:!pr-[5px] [&>div]:sm:!pl-[17px]",
    "[&_input]:sm:!text-base",
    "[&>div_button]:sm:!h-11 [&>div_button]:sm:!px-[18px] [&>div_button]:sm:!text-[15px]",
  ].join(" "),
  lg: [
    "[&>div]:sm:!h-16 [&>div]:sm:!pr-[7px] [&>div]:sm:!pl-[19px] [&>div]:sm:!shadow-[0_12px_32px_-16px_rgb(22_24_31/25%)]",
    "[&_input]:sm:!text-[17px]",
    "[&>div_button]:sm:!h-12 [&>div_button]:sm:!px-[22px] [&>div_button]:sm:!text-base",
  ].join(" "),
} as const;

const fieldShape = [
  "[&>div]:sm:!gap-2.5 [&>div]:sm:!rounded-[12px]",
  "[&>div>div]:!rounded-[12px] [&>div_button]:!rounded-[12px] [&_input]:!rounded-[8px]",
  "[&_.ph-globe]:!size-[18px] [&>div_button]:sm:!gap-1.5 [&_.ph-arrow-right-bold]:sm:!size-[0.86em]",
].join(" ");

/** The light scan field of an about page. */
export const ScanField = ({
  size,
  buttonText,
  className = "",
  ...rest
}: ScanFieldProps & { readonly size: keyof typeof sizes }): ReactElement => (
  <ScanEntryForm
    {...rest}
    variant="pill"
    buttonText={buttonText}
    buttonTrailingIcon="ph-arrow-right-bold"
    className={`${withoutHints} ${fieldShape} ${sizes[size]} ${size === "md" ? "[&>div]:sm:!shadow-none" : ""} ${className}`}
  />
);

/** The scan pill on a dark block. */
export const ScanPill = ({ className = "", ...rest }: ScanFieldProps): ReactElement => (
  <ScanEntryForm
    {...rest}
    variant="dark"
    buttonTrailingIcon="hidden"
    className={[
      withoutHints,
      "[&>div]:sm:!h-auto [&>div]:sm:!gap-2.5 [&>div]:sm:!py-[7px] [&>div]:sm:!pr-[7px] [&>div]:sm:!pl-[19px] [&>div]:sm:!shadow-none",
      "[&_.ph-globe]:sm:!hidden [&_input]:sm:!text-[15px] [&_input]:sm:!leading-5",
      "[&>div_button]:sm:!h-11 [&>div_button]:sm:!px-[18px] [&>div_button]:sm:!text-sm [&>div_button]:!font-bold",
      className,
    ].join(" ")}
  />
);
