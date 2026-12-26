import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";
import { Eyebrow } from "../atoms/eyebrow.tsx";
import { Link } from "../lib/link.tsx";

export type Reference = {
  readonly title?: string | null | undefined;
  readonly url?: string | null | undefined;
};

const sentinelOrigin = "https://safe.invalid";

/** An http, https, or internal relative path, or `null` for another scheme. */
const safeHref = (url: string | null | undefined): string | null => {
  if (url === null || url === undefined) {
    return null;
  }
  if (url.startsWith("/")) {
    if (!URL.canParse(url, sentinelOrigin)) {
      return null;
    }
    const resolved = new URL(url, sentinelOrigin);
    return resolved.origin === sentinelOrigin
      ? `${resolved.pathname}${resolved.search}${resolved.hash}`
      : null;
  }
  if (!URL.canParse(url)) {
    return null;
  }
  const scheme = new URL(url).protocol;
  return scheme === "http:" || scheme === "https:" ? url : null;
};

/**
 * `min-h-6` keeps each link target 24 pixels high (WCAG 2.5.8, target size). A long title wraps,
 * because an ellipsis hides the end of the title on a phone.
 */
const linkClass =
  "block min-h-6 min-w-0 py-1 text-xs leading-4 break-words text-base-content/65 hover:text-base-content/80 hover:underline transition-colors";

/**
 * One source. A reference can come from a scanned site, so only an http, https, or internal
 * relative path becomes a link. Phoenix links another scheme to `#`; the port shows the title as
 * text instead.
 */
const Source = ({
  reference,
  href,
}: {
  readonly reference: Reference;
  readonly href: string | null;
}): ReactElement => {
  const title = reference.title ?? m.default_reference_79ba7698();
  if (href === null) {
    return (
      <span
        data-reference-unlinked=""
        className="min-w-0 py-1 text-xs leading-4 break-words text-base-content/65"
      >
        {title}
      </span>
    );
  }
  return href.startsWith("/") ? (
    <Link href={href} className={linkClass}>
      {title}
    </Link>
  ) : (
    <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
      {title}
    </a>
  );
};

/** The "Sources" list of a checkpoint or a recommendation. */
export const ReferenceList = ({
  references,
}: {
  readonly references: ReadonlyArray<Reference>;
}): ReactElement => (
  <>
    <Eyebrow as="span">{m.default_sources_81739b2f()}</Eyebrow>
    <ul className="mt-1 space-y-0.5">
      {references.map((reference, index) => {
        const href = safeHref(reference.url);
        const internal = href !== null && href.startsWith("/");
        return (
          <li key={`${index}-${reference.url ?? ""}`} className="flex items-start gap-1.5">
            <span
              className={
                internal
                  ? "ph-book-open mt-1.5 size-3 shrink-0 opacity-40"
                  : "ph-arrow-square-out mt-1.5 size-3 shrink-0 opacity-40"
              }
            />
            <Source reference={reference} href={href} />
          </li>
        );
      })}
    </ul>
  </>
);
