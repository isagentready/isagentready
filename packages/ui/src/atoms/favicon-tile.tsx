import type { ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { CompanyBadge } from "./company-badge.tsx";

const sizes = {
  xs: {
    badge: "xs",
    tile: "!size-[22px] !rounded-[7px] border border-border !bg-white dark:!bg-base-300 [&>img]:size-3.5 [&>span]:text-[11px]",
  },
  sm: { badge: "sm", tile: "!size-9 !rounded-[10px] !bg-base-300 [&>span]:text-[15px]" },
  md: {
    badge: "md",
    tile: "!size-9 !rounded-[10px] border border-border !bg-base-200 [&>span]:text-[15px] sm:!size-12 sm:!rounded-[14px] sm:[&>span]:text-[22px]",
  },
  lg: {
    badge: "lg",
    tile: "!size-14 !rounded-[16px] border border-border !bg-base-200 [&>span]:text-[26px]",
  },
} as const;

/**
 * The favicon of a website on a square tile. The first letter of the domain shows until the
 * favicon loads, and when the website has none. The name of the website stands next to the tile,
 * so assistive technology does not read it.
 */
export const FaviconTile = ({
  domain,
  size,
  className,
}: {
  readonly domain: string;
  readonly size: keyof typeof sizes;
  readonly className?: string | undefined;
}): ReactElement => (
  <CompanyBadge
    url={`https://${domain}`}
    name={domain}
    size={sizes[size].badge}
    aria-hidden="true"
    className={cx(
      "!ring-0 [&>span]:font-display [&>span]:font-extrabold [&>span]:leading-none [&>span]:text-base-content",
      sizes[size].tile,
      className,
    )}
  />
);
