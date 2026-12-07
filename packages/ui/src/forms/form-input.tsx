import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import {
  errorRing,
  fieldAria,
  fieldFocusClass,
  FieldIcon,
  fieldId,
  FieldLabel,
  FormError,
  HelperText,
  type FieldSize,
} from "./shared.tsx";

export type FormInputProps = Omit<
  ComponentPropsWithoutRef<"input">,
  "className" | "size" | "value" | "defaultValue"
> & {
  readonly value?: string | number | null | undefined;
  readonly label?: string | undefined;
  readonly helperText?: string | undefined;
  /** The leading icon, for example `ph-globe`. */
  readonly icon?: string | undefined;
  readonly trailingIcon?: string | undefined;
  readonly shape?: "default" | "pill" | undefined;
  readonly size?: FieldSize | undefined;
  readonly error?: string | undefined;
  readonly className?: string | undefined;
};

export const inputShapes = { default: "rounded-2xl", pill: "rounded-full" } as const;
const sizes: Readonly<Record<FieldSize, string>> = {
  sm: "h-9 px-3.5 text-sm",
  md: "h-11 px-4 text-sm",
  lg: "h-13 px-5 text-base",
};
export const iconPaddings: Readonly<Record<FieldSize, string>> = {
  sm: "pl-9",
  md: "pl-11",
  lg: "pl-12",
};

/** A rounded text input with an optional label, icons, helper text and error. */
export const FormInput = ({
  id,
  name,
  value,
  label,
  type = "text",
  helperText,
  icon,
  trailingIcon,
  shape = "default",
  size = "md",
  error,
  className,
  ...rest
}: FormInputProps): ReactElement => {
  const inputId = fieldId(id, name);
  return (
    <div className={cx("space-y-1.5", className)}>
      <FieldLabel label={label} htmlFor={inputId} />
      <div className="relative">
        <FieldIcon icon={icon} size={size} side="left" />
        <input
          type={type}
          id={inputId ?? undefined}
          name={name}
          defaultValue={value ?? undefined}
          {...fieldAria(inputId, helperText, error)}
          className={cx(
            "w-full bg-base-200 text-base-content placeholder-base-content/40",
            "border border-base-content/8 hover:border-base-content/20",
            "transition-all duration-200",
            "focus:border-primary/40 focus:bg-base-200",
            fieldFocusClass,
            inputShapes[shape],
            sizes[size],
            icon !== undefined && iconPaddings[size],
            trailingIcon !== undefined && "pr-11",
            errorRing(error),
          )}
          {...rest}
        />
        <FieldIcon icon={trailingIcon} size={size} side="right" />
      </div>
      <HelperText id={inputId} text={helperText} />
      <FormError id={inputId} error={error} />
    </div>
  );
};
