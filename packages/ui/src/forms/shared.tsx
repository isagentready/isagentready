import type { ReactElement } from "react";
import { Eyebrow } from "../atoms/eyebrow.tsx";
import { cx } from "../lib/cx.ts";

export type FieldSize = "sm" | "md" | "lg";

/** The focus classes of every text field. The visible outline matches the one on buttons and links. */
export const fieldFocusClass =
  "outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

export const iconSizes: Readonly<Record<FieldSize, string>> = {
  sm: "size-4",
  md: "size-5",
  lg: "size-5",
};

export const helperId = (id: string | null): string | undefined =>
  id === null ? undefined : `${id}-helper`;
export const errorId = (id: string | null): string | undefined =>
  id === null ? undefined : `${id}-error`;

/** The id of a field: the `id`, or else the `name` with each run of other characters as a dash. */
export const fieldId = (
  id: string | null | undefined,
  name: string | null | undefined,
): string | null => {
  if (id !== undefined && id !== null && id !== "") {
    return id;
  }
  const normalized = (name ?? "").replaceAll(/[^a-zA-Z0-9_-]+/g, "-").replaceAll(/^-+|-+$/g, "");
  return normalized === "" ? null : normalized;
};

/** The `aria-describedby` value: the helper text and the error of the field. */
export const describedBy = (
  id: string | null,
  helperText: string | undefined,
  error: string | undefined,
): string | undefined => {
  const ids = [
    helperText === undefined ? undefined : helperId(id),
    error === undefined ? undefined : errorId(id),
  ].filter((value) => value !== undefined);
  return ids.length === 0 ? undefined : ids.join(" ");
};

/** The ARIA attributes of a field with its helper text and its error. */
export const fieldAria = (
  id: string | null,
  helperText: string | undefined,
  error: string | undefined,
): {
  readonly "aria-describedby": string | undefined;
  readonly "aria-invalid": "true" | undefined;
} => ({
  "aria-describedby": describedBy(id, helperText, error),
  "aria-invalid": error === undefined ? undefined : "true",
});

/** The error ring of a field with an error. */
export const errorRing = (error: string | undefined): string | undefined =>
  error === undefined ? undefined : "ring-2 ring-error/50";

/** The label above a field, when the field has a label. */
export const FieldLabel = ({
  label,
  htmlFor,
}: {
  readonly label: string | undefined;
  readonly htmlFor: string | null;
}): ReactElement | null =>
  label === undefined ? null : (
    <Eyebrow as="label" tone="muted" htmlFor={htmlFor ?? undefined}>
      {label}
    </Eyebrow>
  );

/** An icon inside a field, at the left or the right side. */
export const FieldIcon = ({
  icon,
  size,
  side,
  className,
}: {
  readonly icon: string | undefined;
  readonly size: FieldSize;
  readonly side: "left" | "right";
  readonly className?: string | undefined;
}): ReactElement | null =>
  icon === undefined ? null : (
    <span
      className={cx(
        side === "left" ? "absolute left-3.5" : "absolute right-3.5",
        "top-1/2 -translate-y-1/2 text-base-content/40 pointer-events-none",
        className,
      )}
    >
      <span className={cx(icon, iconSizes[size])} />
    </span>
  );

export type FormErrorProps = {
  readonly error?: string | null | undefined;
  /** The base id. The message gets `<id>-error`. */
  readonly id?: string | null | undefined;
  readonly className?: string | undefined;
};

/** A form error with a warning icon and `role="alert"`. */
export const FormError = ({ error, id = null, className }: FormErrorProps): ReactElement | null =>
  error === undefined || error === null ? null : (
    <p
      id={errorId(id)}
      role="alert"
      className={cx("flex items-center gap-1.5 text-sm text-error", className)}
    >
      <span className="ph-warning-circle-fill size-4" />
      {error}
    </p>
  );

/**
 * The helper text below a field. The default tone keeps a contrast above 4.5:1 on the page and
 * card backgrounds of both themes (`/50` measured 3.36:1 in the light theme).
 */
export const HelperText = ({
  id,
  text,
  className = "text-sm text-base-content/80",
}: {
  readonly id: string | null;
  readonly text: string | undefined;
  readonly className?: string;
}): ReactElement | null =>
  text === undefined ? null : (
    <p id={helperId(id)} className={className}>
      {text}
    </p>
  );
