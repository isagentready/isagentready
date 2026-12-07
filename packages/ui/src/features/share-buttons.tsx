import { m } from "@isagentready/i18n";
import type { ReactElement } from "react";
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
      label={m.default_copy_link_8a79ef66()}
      title={m.default_copy_link_8a79ef66()}
      size="md"
      variant="ghost"
      className={actionClass}
    />
  </div>
);
