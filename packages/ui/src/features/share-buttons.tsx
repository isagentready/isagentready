import { m } from "@isagentready/i18n";
import { useEffect, useRef, type ReactElement } from "react";
import { CopyButton } from "../atoms/copy-button.tsx";
import { IconButton } from "../atoms/icon-button.tsx";
import { cx } from "../lib/cx.ts";

export type ShareButtonsProps = {
  /** The full URL to share. */
  readonly url: string;
  /** The share text of the social platforms. */
  readonly title: string;
  readonly className?: string | undefined;
  /** The classes of each icon-only action. */
  readonly actionClass?: string | undefined;
};

/** Encodes a value the same way as `URI.encode_www_form/1`: a space becomes `+`. */
const encodeForm = (value: string): string =>
  encodeURIComponent(value)
    .replaceAll("%20", "+")
    // `encodeURIComponent` keeps these characters; `URI.encode_www_form/1` escapes them.
    .replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);

/** Share links for LinkedIn and X, and a copy button for the link. */
export const ShareButtons = ({
  url,
  title,
  className,
  actionClass,
}: ShareButtonsProps): ReactElement => (
  <div className={cx("flex items-center gap-1", className)}>
    <IconButton
      href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeForm(url)}`}
      target="_blank"
      rel="noopener noreferrer"
      icon="ph-linkedin-logo-bold"
      label={m.default_share_on_linkedin_d3cc4e8f()}
      title={m.default_share_on_linkedin_d3cc4e8f()}
      variant="ghost"
      size="sm"
      className={cx("text-base-content/50 hover:text-base-content", actionClass)}
    />
    <IconButton
      href={`https://twitter.com/intent/tweet?text=${encodeForm(title)}&url=${encodeForm(url)}`}
      target="_blank"
      rel="noopener noreferrer"
      icon="ph-x-logo-bold"
      label={m.default_share_on_x_5969ce77()}
      title={m.default_share_on_x_5969ce77()}
      variant="ghost"
      size="sm"
      className={cx("text-base-content/50 hover:text-base-content", actionClass)}
    />
    <CopyButton
      text={url}
      snippet="share-link"
      label={m.default_copy_link_8a79ef66()}
      title={m.default_copy_link_8a79ef66()}
      size="md"
      variant="ghost"
      className={actionClass}
    />
  </div>
);

export type ShareMenuProps = ShareButtonsProps & {
  /** The label of the menu button, for example "Share". */
  readonly label: string;
  /** The classes of the menu button, so that it matches the buttons beside it. */
  readonly summaryClass?: string | undefined;
};

const menuButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-ink px-[18px] py-[11px] text-sm font-semibold leading-[18px] text-ink-content dark:bg-base-content dark:text-base-200";

/**
 * One "Share" button that opens the share links and the copy button. A click outside the menu or
 * the Escape key closes it.
 */
export const ShareMenu = ({
  label,
  className,
  summaryClass,
  ...buttons
}: ShareMenuProps): ReactElement => {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: Event): void => {
      const menu = ref.current;
      if (menu === null || !menu.open) return;
      const outside = event.target instanceof Node && !menu.contains(event.target);
      if (event instanceof KeyboardEvent) {
        // Escape closes the menu. The focus goes back to the button only from inside the menu.
        if (event.key !== "Escape") return;
        const inside = menu.contains(document.activeElement);
        menu.open = false;
        if (inside) menu.querySelector("summary")?.focus();
      } else if (outside) {
        menu.open = false;
      }
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", close);
    };
  }, []);
  return (
    <details ref={ref} data-share-menu="" className={cx("relative", className)}>
      <summary
        className={cx(
          "cursor-pointer list-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring [&::-webkit-details-marker]:hidden",
          summaryClass ?? menuButton,
        )}
      >
        <span className="ph-export-bold size-[15px] shrink-0 max-sm:hidden" aria-hidden="true" />
        {label}
      </summary>
      <div className="absolute right-0 top-[calc(100%+0.5rem)] z-20 rounded-2xl border border-base-content/10 bg-base-100 p-1.5 shadow-lg">
        <ShareButtons {...buttons} />
      </div>
    </details>
  );
};
