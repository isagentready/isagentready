import type { ReactElement } from "react";

const icons = {
  left: "ph-arrow-left-bold size-[0.95em]",
  right: "ph-arrow-right-bold size-[0.95em]",
  "up-right": "ph-arrow-up-right-bold size-[0.8em]",
} as const;

/**
 * A short label with an arrow after it, or before it for `left`. The arrow is an icon, because the
 * fonts of the site have no arrow glyphs. The last word and the arrow stay on one line.
 */
export const ArrowText = ({
  label,
  direction = "right",
}: {
  readonly label: string;
  readonly direction?: keyof typeof icons | undefined;
}): ReactElement => {
  const icon = (
    <span className={`${icons[direction]} inline-block align-[-0.1em]`} aria-hidden="true" />
  );
  if (direction === "left") {
    return (
      <span className="whitespace-nowrap">
        {icon} {label}
      </span>
    );
  }
  const lastWord = label.lastIndexOf(" ") + 1;
  return (
    <>
      {label.slice(0, lastWord)}
      <span className="whitespace-nowrap">
        {label.slice(lastWord)} {icon}
      </span>
    </>
  );
};
