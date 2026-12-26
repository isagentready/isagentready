import { m } from "@isagentready/i18n";
import type { ComponentPropsWithoutRef, ReactElement, ReactNode } from "react";
import { Button } from "../core/button.tsx";
import { FaviconPreview, useFaviconPreview } from "../forms/favicon-preview.tsx";
import { fieldAria, FormError } from "../forms/shared.tsx";
import { UrlInput } from "../forms/url-input.tsx";
import { cx } from "../lib/cx.ts";

const scanParamDescription = "The URL of the website to scan";

/** The WebMCP declarative tool attributes of a form. Without a tool name, none. */
export const webmcpToolAttributes = (
  toolName: string | null,
  description: string,
): Readonly<Record<string, string>> =>
  toolName === null ? {} : { toolname: toolName, tooldescription: description };

/** The WebMCP parameter description of the URL input of a scan form. */
export const webmcpParamAttributes = (toolName: string | null): Readonly<Record<string, string>> =>
  toolName === null ? {} : { toolparamdescription: scanParamDescription };

export type ScanFormVariant = "default" | "pill" | "dark";

export type ScanFormProps = Omit<ComponentPropsWithoutRef<"form">, "className" | "children"> & {
  readonly placeholder: string;
  readonly buttonText: string;
  readonly buttonIcon?: string | undefined;
  readonly buttonTrailingIcon?: string | undefined;
  readonly size?: "sm" | "md" | "lg" | undefined;
  readonly variant?: ScanFormVariant | undefined;
  /** The id of the URL input. The default is `scan-url`. */
  readonly inputId?: string | undefined;
  readonly name?: string | undefined;
  readonly value?: string | null | undefined;
  readonly error?: string | undefined;
  readonly submitting?: boolean | undefined;
  readonly className?: string | undefined;
  /** The WebMCP tool name. A page declares each tool one time, so a second form passes null. */
  readonly toolName?: string | null | undefined;
  readonly toolDescription?: string | undefined;
  /**
   * Content below the field and its button. A button in it comes after the scan button, so Enter
   * in the field still scans the site.
   */
  readonly hint?: ReactNode;
};

/** The tool attributes of a form of the page. A form without a tool name has none. */
const toolAttributes = ({
  toolName = null,
  toolDescription = "",
}: Pick<ScanFormProps, "toolName" | "toolDescription">): Readonly<Record<string, string>> =>
  webmcpToolAttributes(toolName, toolDescription);

const pillButtonClass =
  "h-14 !min-h-0 w-full shrink-0 gap-2 px-7 text-base font-semibold leading-5 sm:h-[54px] sm:w-auto [&_[class^=ph-]]:size-[17px]";

const PillField = ({
  inputId,
  name,
  value,
  placeholder,
  error,
  toolName,
  dark,
}: {
  readonly inputId: string;
  readonly name: string | undefined;
  readonly value: string | null | undefined;
  readonly placeholder: string;
  readonly error: string | undefined;
  readonly toolName: string | null;
  readonly dark: boolean;
}): ReactElement => {
  const ref = useFaviconPreview<HTMLDivElement>();
  return (
    <div
      ref={ref}
      className={cx(
        "flex h-14 min-w-0 shrink-0 items-center gap-2.5 rounded-full border border-[var(--field-border)] px-5 sm:h-auto sm:flex-1 sm:shrink sm:gap-[14px] sm:border-0 sm:bg-transparent sm:px-0",
        "max-sm:has-[input:focus-visible]:outline-2 max-sm:has-[input:focus-visible]:outline-offset-2 max-sm:has-[input:focus-visible]:outline-focus-ring",
        dark ? "bg-base-300" : "bg-white dark:bg-base-200",
      )}
    >
      <FaviconPreview className="size-5" />
      <span
        className="shrink-0 text-base text-muted sm:font-mono sm:text-[15px] sm:leading-5"
        aria-hidden="true"
      >
        https://
      </span>
      <label htmlFor={inputId} className="sr-only">
        {m.default_website_url_bd3a3811()}
      </label>
      <input
        type="text"
        id={inputId}
        name={name}
        defaultValue={value ?? undefined}
        placeholder={placeholder}
        {...fieldAria(inputId, undefined, error)}
        inputMode="url"
        autoComplete="url"
        data-url-input=""
        data-scan-shortcut=""
        className={cx(
          "min-w-0 w-full flex-1 bg-transparent -ml-1.5 sm:-ml-2 text-base text-base-content placeholder:text-muted sm:text-[19px]",
          "rounded-full outline-none",
        )}
        {...webmcpParamAttributes(toolName)}
      />
      <span
        className={cx(
          "hidden shrink-0 items-center rounded-[6px] border px-2 lg:mr-1 py-1 font-mono text-[11px] font-medium leading-[14px] tracking-[0.04em] text-muted lg:inline-flex",
          dark ? "border-border" : "border-[var(--field-border)]",
        )}
        aria-hidden="true"
      >
        ⌘K
      </span>
    </div>
  );
};

const DefaultForm = ({
  placeholder,
  buttonText,
  leadingIcon,
  trailingIcon,
  size,
  name,
  value,
  error,
  submitting,
  className,
  id,
  toolName,
  toolDescription,
  hint,
  ...rest
}: ScanFormProps & {
  readonly leadingIcon: string | undefined;
  readonly trailingIcon: string | undefined;
}): ReactElement => (
  <form
    id={id}
    noValidate
    aria-busy={submitting ? "true" : undefined}
    className={cx(
      "flex flex-col sm:flex-row gap-3 w-full max-w-xl",
      hint !== undefined && "sm:flex-wrap",
      className,
    )}
    {...toolAttributes({ toolName, toolDescription })}
    {...rest}
  >
    <div className="flex-1 min-w-0">
      <label htmlFor="scan-url" className="sr-only">
        {m.default_website_url_bd3a3811()}
      </label>
      <UrlInput
        id="scan-url"
        name={name}
        value={value}
        placeholder={placeholder}
        size={size}
        error={error}
        autoComplete="url"
        {...webmcpParamAttributes(toolName ?? null)}
      />
    </div>
    <Button
      type="submit"
      variant="primary"
      size={size}
      shape="pill"
      icon={leadingIcon}
      trailingIcon={trailingIcon}
      loading={submitting}
      className="shrink-0"
    >
      {buttonText}
    </Button>
    {hint}
  </form>
);

const pillTones = {
  dark: "sm:border-border sm:bg-base-200 sm:shadow-[0_28px_56px_-24px_rgba(0,0,0,0.5)]",
  light:
    "sm:border-[var(--field-border)] sm:bg-white sm:shadow-[0_28px_56px_-28px_rgba(22,24,31,0.2),0_2px_6px_rgba(22,24,31,0.05)] sm:dark:bg-base-200",
};

/** The large pill of the hero: the field and the button share one border from the `sm` width. */
const PillForm = ({
  tone,
  placeholder,
  buttonText,
  leadingIcon,
  trailingIcon,
  inputId = "scan-url",
  name,
  value,
  error,
  submitting,
  className,
  id,
  toolName,
  toolDescription,
  hint,
  ...rest
}: Omit<ScanFormProps, "variant" | "size" | "buttonIcon" | "buttonTrailingIcon"> & {
  readonly tone: keyof typeof pillTones;
  readonly leadingIcon: string | undefined;
  readonly trailingIcon: string;
}): ReactElement => (
  <form
    id={id}
    noValidate
    data-theme={tone === "dark" ? "dark" : undefined}
    aria-busy={submitting ? "true" : undefined}
    className={cx("w-full max-w-[760px] bg-transparent", className)}
    {...toolAttributes({ toolName, toolDescription })}
    {...rest}
  >
    <div
      className={cx(
        "flex w-full flex-col gap-2.5 text-base-content sm:h-[76px] sm:flex-row sm:items-center sm:gap-[14px] sm:rounded-full sm:border sm:pl-7 sm:pr-2",
        // The ring goes around the visible edge of the field, not around the bare input in it.
        "sm:has-[input:focus-visible]:outline-2 sm:has-[input:focus-visible]:outline-offset-2 sm:has-[input:focus-visible]:outline-focus-ring",
        pillTones[tone],
      )}
    >
      <PillField
        inputId={inputId}
        name={name}
        value={value}
        placeholder={placeholder}
        error={error}
        toolName={toolName ?? null}
        dark={tone === "dark"}
      />
      <Button
        type="submit"
        variant="primary"
        size="lg"
        shape="pill"
        icon={leadingIcon}
        trailingIcon={trailingIcon}
        loading={submitting}
        className={pillButtonClass}
      >
        {buttonText}
      </Button>
    </div>
    <FormError id={inputId} error={error} className="mt-2 sm:px-5" />
    {hint}
  </form>
);

/** A URL input with the scan button, for the hero, landing and empty states. */
export const ScanForm = ({
  buttonIcon,
  buttonTrailingIcon,
  size = "md",
  variant = "default",
  inputId,
  submitting = false,
  id = "scan-form",
  toolName = "scan_website",
  toolDescription = "Scan a website URL for AI agent readiness across 4 categories",
  ...rest
}: ScanFormProps): ReactElement => {
  const shared = { ...rest, submitting, id, toolName, toolDescription };
  return variant === "default" ? (
    <DefaultForm
      {...shared}
      size={size}
      leadingIcon={buttonIcon ?? "ph-scan-bold"}
      trailingIcon={buttonTrailingIcon}
    />
  ) : (
    <PillForm
      {...shared}
      tone={variant === "dark" ? "dark" : "light"}
      inputId={inputId}
      leadingIcon={buttonIcon}
      trailingIcon={buttonTrailingIcon ?? "ph-arrow-right-bold"}
    />
  );
};
