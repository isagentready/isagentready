import { m } from "@isagentready/i18n";
import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { Button } from "../core/button.tsx";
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

export type ScanFormProps = Omit<ComponentPropsWithoutRef<"form">, "className" | "children"> & {
  readonly placeholder: string;
  readonly buttonText: string;
  readonly buttonIcon?: string | undefined;
  readonly size?: "sm" | "md" | "lg" | undefined;
  readonly name?: string | undefined;
  readonly value?: string | null | undefined;
  readonly error?: string | undefined;
  readonly submitting?: boolean | undefined;
  readonly className?: string | undefined;
  /** The WebMCP tool name. A page declares each tool one time, so a second form passes null. */
  readonly toolName?: string | null | undefined;
  readonly toolDescription?: string | undefined;
};

/** A URL input with the scan button, for the hero, landing and empty states. */
export const ScanForm = ({
  placeholder,
  buttonText,
  buttonIcon = "ph-scan-bold",
  size = "md",
  name,
  value,
  error,
  submitting = false,
  id = "scan-form",
  className,
  toolName = "scan_website",
  toolDescription = "Scan a website URL for AI agent readiness across 4 categories",
  ...rest
}: ScanFormProps): ReactElement => (
  <form
    id={id}
    noValidate
    aria-busy={submitting ? "true" : undefined}
    className={cx("flex flex-col sm:flex-row gap-3 w-full max-w-xl", className)}
    {...webmcpToolAttributes(toolName, toolDescription)}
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
        {...webmcpParamAttributes(toolName)}
      />
    </div>
    <Button
      type="submit"
      variant="primary"
      size={size}
      shape="pill"
      icon={buttonIcon}
      loading={submitting}
      className="shrink-0"
    >
      {buttonText}
    </Button>
  </form>
);
