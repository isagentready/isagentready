import { m } from "@isagentready/i18n";
import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { Button } from "../core/button.tsx";
import { fieldAria, fieldFocusClass, FormError } from "../forms/shared.tsx";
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
};

const pillButtonClass = "w-full shrink-0 sm:w-auto sm:px-7";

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
}): ReactElement => (
  <div
    className={cx(
      "flex h-14 min-w-0 flex-1 items-center gap-2.5 rounded-full px-4 sm:h-auto sm:gap-[14px] sm:bg-transparent sm:px-0",
      dark ? "bg-base-300" : "bg-base-100",
    )}
  >
    <span className="ph-globe shrink-0 text-xl text-muted" aria-hidden="true" />
    <span
      className="hidden shrink-0 font-mono text-[15px] leading-5 text-muted sm:inline"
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
      className={cx(
        "min-w-0 w-full flex-1 bg-transparent text-base text-base-content placeholder:text-muted sm:text-[19px]",
        "rounded-full outline-none",
        fieldFocusClass,
      )}
      {...webmcpParamAttributes(toolName)}
    />
    <span
      className="hidden shrink-0 items-center rounded-[6px] border border-[var(--field-border)] px-2 py-1 font-mono text-[11px] font-medium leading-[14px] tracking-[0.04em] text-muted lg:inline-flex"
      aria-hidden="true"
    >
      ⌘K
    </span>
  </div>
);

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
  ...rest
}: ScanFormProps & {
  readonly leadingIcon: string | undefined;
  readonly trailingIcon: string | undefined;
}): ReactElement => (
  <form
    id={id}
    noValidate
    aria-busy={submitting ? "true" : undefined}
    className={cx("flex flex-col sm:flex-row gap-3 w-full max-w-xl", className)}
    {...webmcpToolAttributes(toolName ?? null, toolDescription ?? "")}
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
  </form>
);

/** A URL input with the scan button, for the hero, landing and empty states. */
export const ScanForm = ({
  placeholder,
  buttonText,
  buttonIcon,
  buttonTrailingIcon,
  size = "md",
  variant = "default",
  inputId,
  name,
  value,
  error,
  submitting = false,
  id = "scan-form",
  className,
  toolName = "scan_website",
  toolDescription = "Scan a website URL for AI agent readiness across 4 categories",
  ...rest
}: ScanFormProps): ReactElement => {
  if (variant === "default") {
    return (
      <DefaultForm
        placeholder={placeholder}
        buttonText={buttonText}
        leadingIcon={buttonIcon ?? "ph-scan-bold"}
        trailingIcon={buttonTrailingIcon}
        size={size}
        name={name}
        value={value}
        error={error}
        submitting={submitting}
        id={id}
        className={className}
        toolName={toolName}
        toolDescription={toolDescription}
        {...rest}
      />
    );
  }
  const dark = variant === "dark";
  const resolvedInputId = inputId ?? "scan-url";
  const leadingIcon = buttonIcon;
  const trailingIcon = buttonTrailingIcon ?? "ph-arrow-right-bold";
  return (
    <form
      id={id}
      noValidate
      data-theme={dark ? "dark" : undefined}
      aria-busy={submitting ? "true" : undefined}
      className={cx("w-full max-w-[760px]", className)}
      {...webmcpToolAttributes(toolName, toolDescription)}
      {...rest}
    >
      <div
        className={cx(
          "flex w-full flex-col gap-3 rounded-[20px] border p-2 sm:h-[76px] sm:flex-row sm:items-center sm:gap-[14px] sm:rounded-full sm:py-0 sm:pl-[28px] sm:pr-1.5",
          dark
            ? "border-border bg-base-200 text-base-content shadow-[0_28px_56px_-24px_rgba(0,0,0,0.5)]"
            : "border-[var(--field-border)] bg-base-200 text-base-content shadow-[0_28px_56px_-28px_rgba(22,24,31,0.22),0_2px_6px_rgba(22,24,31,0.05)]",
        )}
      >
        <PillField
          inputId={resolvedInputId}
          name={name}
          value={value}
          placeholder={placeholder}
          error={error}
          toolName={toolName}
          dark={dark}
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
      <FormError id={resolvedInputId} error={error} className="mt-2 px-5" />
    </form>
  );
};
