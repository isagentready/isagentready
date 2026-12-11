import { useEffect, useId, useRef, type ComponentPropsWithoutRef, type ReactElement } from "react";
import { extractDomain } from "../hooks/favicon.ts";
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
  // `extractDomain` reads the host text itself. The server (workerd) and the browser (Chromium)
  // parse some hosts differently: Chromium accepts a space in a host and decodes `%3A` in an
  // IPv6 literal. With the parser alone, the server rendered no image and the browser did, and
  // React failed the hydration of the page.
  const domain = extractDomain(url);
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
