import { useEffect, useId, useRef, type ComponentPropsWithoutRef, type ReactElement } from "react";
import { faviconFallback } from "../hooks/favicon-fallback.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";

type Size = "xs" | "sm" | "md" | "lg";

export type CompanyBadgeProps = Omit<ComponentPropsWithoutRef<"div">, "className" | "children"> & {
  /** The website URL of the favicon. */
  readonly url?: string | null | undefined;
  /** The company name, for the alternative text and the fallback initial. */
  readonly name: string;
  readonly size?: Size | undefined;
  readonly className?: string | undefined;
};

const containers: Readonly<Record<Size, string>> = {
  xs: "size-6 rounded-full",
  sm: "size-8 rounded-full",
  md: "size-10 rounded-full",
  lg: "size-12 rounded-full",
};
const imageSizes: Readonly<Record<Size, number>> = { xs: 16, sm: 20, md: 24, lg: 28 };
const initialSizes: Readonly<Record<Size, string>> = {
  xs: "text-xs",
  sm: "text-sm",
  md: "text-base",
  lg: "text-lg",
};

/**
 * The host text of a URL that the server (workerd) and the browser (Chromium) parse the same way:
 * letters, digits, marks, `-`, `_` and the four IDNA dots. Chromium also accepts a space in a host
 * and decodes `%3A` in an IPv6 literal, and workerd refuses both hosts.
 */
const PORTABLE_HOST = /^[\p{L}\p{N}\p{M}_.\u3002\uFF0E\uFF61-]+$/u;

/** The domain of a URL without the protocol and without `www.`, or null. */
const companyDomain = (url: string | null | undefined): string | null => {
  if (url === null || url === undefined || url === "") {
    return null;
  }
  const full = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  const authority = full.replace(/^https?:\/\//i, "").split(/[/?#\\]/, 1)[0] ?? "";
  const host = authority.slice(authority.lastIndexOf("@") + 1).replace(/:\d*$/, "");
  return PORTABLE_HOST.test(host) && URL.canParse(full)
    ? new URL(full).hostname.replace(/^www\./, "") || null
    : null;
};

/** A company badge with the favicon of the website. The first letter of the name is the fallback. */
export const CompanyBadge = ({
  url,
  name,
  size = "md",
  className,
  ...rest
}: CompanyBadgeProps): ReactElement => {
  const ref = useRef<HTMLDivElement>(null);
  const generatedId = `cb-${useId()}`;
  // The server and the browser must give the same domain, or React fails the hydration.
  const domain = companyDomain(url);
  useEffect(() => mountOn(ref, faviconFallback), [domain]);
  return (
    <div
      {...rest}
      ref={ref}
      // The behaviour needs a stable id. Like the Phoenix hook id, it wins over an `id` prop.
      id={generatedId}
      className={cx(
        "inline-flex items-center justify-center shrink-0 overflow-hidden",
        "bg-base-200 dark:bg-base-300",
        "ring-1 ring-base-content/10",
        containers[size],
        className,
      )}
      data-domain={domain ?? undefined}
      data-initial={name.charAt(0).toUpperCase()}
    >
      {domain !== null && (
        <img
          alt={`${name} favicon`}
          width={imageSizes[size]}
          height={imageSizes[size]}
          className="hidden object-contain"
          data-favicon-img=""
        />
      )}
      <span
        className={cx("font-bold text-base-content/60", initialSizes[size])}
        data-favicon-initial=""
      >
        {name.charAt(0).toUpperCase()}
      </span>
    </div>
  );
};
