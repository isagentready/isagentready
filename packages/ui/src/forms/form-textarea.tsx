import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { Eyebrow } from "../atoms/eyebrow.tsx";
import { cx } from "../lib/cx.ts";
import { describedBy, fieldFocusClass, fieldId, FormError, HelperText } from "./shared.tsx";

export type FormTextareaProps = Omit<
  ComponentPropsWithoutRef<"textarea">,
  "className" | "value" | "defaultValue"
> & {
  readonly value?: string | null | undefined;
  readonly label?: string | undefined;
  readonly helperText?: string | undefined;
  /** Uses the monospace font, for code or file contents. */
  readonly mono?: boolean | undefined;
  readonly error?: string | undefined;
  readonly className?: string | undefined;
};

/** A multi-line text field with the label, surface and focus ring of `FormInput`. */
export const FormTextarea = ({
  id,
  name,
  value,
  label,
  helperText,
  mono = false,
  error,
  className,
  ...rest
}: FormTextareaProps): ReactElement => {
  const textareaId = fieldId(id, name);
  return (
    <div className={cx("space-y-1.5", className)}>
      {label !== undefined && (
        <Eyebrow as="label" tone="muted" htmlFor={textareaId ?? undefined}>
          {label}
        </Eyebrow>
      )}
      <textarea
        id={textareaId ?? undefined}
        name={name}
        defaultValue={value ?? undefined}
        aria-describedby={describedBy(textareaId, helperText, error)}
        aria-invalid={error === undefined ? undefined : "true"}
        className={cx(
          "block w-full rounded-2xl px-4 py-3 text-sm",
          "bg-base-200 text-base-content placeholder-base-content/40",
          "border border-base-content/8 hover:border-base-content/20",
          "transition-all duration-200",
          "focus:border-primary/40 focus:bg-base-200",
          fieldFocusClass,
          mono && "font-mono",
          error !== undefined && "ring-2 ring-error/50",
        )}
        {...rest}
      />
      <HelperText id={textareaId} text={helperText} />
      <FormError id={textareaId} error={error} />
    </div>
  );
};
