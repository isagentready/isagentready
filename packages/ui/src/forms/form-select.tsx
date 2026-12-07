import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { cx } from "../lib/cx.ts";
import { iconPaddings, inputShapes } from "./form-input.tsx";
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

/** An option: a label that is also the value, or a `[label, value]` pair. */
export type SelectOption = string | readonly [label: string, value: string];

export type FormSelectProps = Omit<
  ComponentPropsWithoutRef<"select">,
  "className" | "size" | "value" | "defaultValue"
> & {
  readonly value?: string | null | undefined;
  readonly label?: string | undefined;
  /** The placeholder option. */
  readonly prompt?: string | undefined;
  readonly helperText?: string | undefined;
  readonly options: ReadonlyArray<SelectOption>;
  readonly icon?: string | undefined;
  readonly shape?: "default" | "pill" | undefined;
  readonly size?: FieldSize | undefined;
  readonly error?: string | undefined;
  readonly className?: string | undefined;
};

const sizes: Readonly<Record<FieldSize, string>> = {
  sm: "h-9 pl-3.5 pr-9 text-sm",
  md: "h-11 pl-4 pr-10 text-sm",
  lg: "h-13 pl-5 pr-11 text-base",
};

const optionParts = (option: SelectOption): readonly [string, string] =>
  typeof option === "string" ? [option, option] : option;

/** A rounded select with an optional leading icon. */
export const FormSelect = ({
  id,
  name,
  value,
  label,
  prompt,
  helperText,
  options,
  icon,
  shape = "default",
  size = "md",
  error,
  className,
  ...rest
}: FormSelectProps): ReactElement => {
  const selectId = fieldId(id, name);
  return (
    <div className={cx("space-y-1.5", className)}>
      <FieldLabel label={label} htmlFor={selectId} />
      <div className="relative">
        <FieldIcon icon={icon} size={size} side="left" className="z-10" />
        <select
          id={selectId ?? undefined}
          name={name}
          defaultValue={value ?? undefined}
          {...fieldAria(selectId, helperText, error)}
          className={cx(
            "w-full bg-base-200 text-base-content appearance-none cursor-pointer",
            "border border-base-content/8 hover:border-base-content/20",
            "transition-all duration-200",
            "focus:border-primary/40 focus:bg-base-200",
            fieldFocusClass,
            inputShapes[shape],
            sizes[size],
            icon !== undefined && iconPaddings[size],
            errorRing(error),
          )}
          {...rest}
        >
          {prompt !== undefined && <option value="">{prompt}</option>}
          {options.map((option) => {
            const [optionLabel, optionValue] = optionParts(option);
            return (
              <option key={optionValue} value={optionValue}>
                {optionLabel}
              </option>
            );
          })}
        </select>
        <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-base-content/40 pointer-events-none">
          <span className="ph-caret-down size-4" />
        </span>
      </div>
      <HelperText id={selectId} text={helperText} />
      <FormError id={selectId} error={error} />
    </div>
  );
};
