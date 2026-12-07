import type { ComponentPropsWithoutRef, ReactElement, ReactNode } from "react";
import { cx } from "../lib/cx.ts";
import type { SelectOption } from "../forms/form-select.tsx";
import { Icon } from "./icon.tsx";

type InputType =
  | "checkbox"
  | "color"
  | "date"
  | "datetime-local"
  | "email"
  | "file"
  | "month"
  | "number"
  | "password"
  | "search"
  | "select"
  | "tel"
  | "text"
  | "textarea"
  | "time"
  | "url"
  | "week"
  | "hidden";

export type InputProps = Omit<
  ComponentPropsWithoutRef<"input">,
  "type" | "className" | "value" | "defaultValue"
> & {
  readonly type?: InputType | undefined;
  readonly label?: string | undefined;
  readonly value?: string | number | boolean | null | undefined;
  /** The translated errors of the field. */
  readonly errors?: ReadonlyArray<string> | undefined;
  /** The options of a `select`. */
  readonly options?: ReadonlyArray<SelectOption> | undefined;
  /** The prompt option of a `select`. */
  readonly prompt?: string | undefined;
  /** Replaces the default classes of the input. */
  readonly className?: string | undefined;
  /** Replaces the default error class of the input. */
  readonly errorClass?: string | undefined;
};

const ErrorMessage = ({ children }: { readonly children: ReactNode }): ReactElement => (
  <p className="mt-1.5 flex gap-2 items-center text-sm text-error">
    <Icon name="ph-warning-circle" className="size-5" />
    {children}
  </p>
);

const Errors = ({ errors }: { readonly errors: ReadonlyArray<string> }): ReactElement => (
  <>
    {errors.map((error) => (
      <ErrorMessage key={error}>{error}</ErrorMessage>
    ))}
  </>
);

const Checkbox = ({
  id,
  name,
  label,
  value,
  errors = [],
  className,
  ...rest
}: InputProps): ReactElement => (
  <div className="fieldset mb-2">
    <label htmlFor={id}>
      <input type="hidden" name={name} value="false" disabled={rest.disabled} form={rest.form} />
      <span className="label">
        <input
          type="checkbox"
          id={id}
          name={name}
          value="true"
          defaultChecked={value === true || value === "true"}
          className={className ?? "checkbox checkbox-sm"}
          {...rest}
        />
        {label}
      </span>
    </label>
    <Errors errors={errors} />
  </div>
);

const Select = ({
  id,
  name,
  label,
  value,
  errors = [],
  options = [],
  prompt,
  multiple,
  className,
  errorClass,
}: InputProps): ReactElement => (
  <div className="fieldset mb-2">
    <label htmlFor={id}>
      {label !== undefined && <span className="label mb-1">{label}</span>}
      <select
        id={id}
        name={name}
        className={cx(
          className ?? "w-full select",
          errors.length > 0 && (errorClass ?? "select-error"),
        )}
        multiple={multiple}
        defaultValue={value === null || value === undefined ? undefined : String(value)}
      >
        {prompt !== undefined && <option value="">{prompt}</option>}
        {options.map((option) => {
          const [optionLabel, optionValue] = typeof option === "string" ? [option, option] : option;
          return (
            <option key={optionValue} value={optionValue}>
              {optionLabel}
            </option>
          );
        })}
      </select>
    </label>
    <Errors errors={errors} />
  </div>
);

const Textarea = ({
  id,
  name,
  label,
  value,
  errors = [],
  className,
  errorClass,
}: InputProps): ReactElement => (
  <div className="fieldset mb-2">
    <label htmlFor={id}>
      {label !== undefined && <span className="label mb-1">{label}</span>}
      <textarea
        id={id}
        name={name}
        className={cx(
          className ?? "w-full textarea",
          errors.length > 0 && (errorClass ?? "textarea-error"),
        )}
        defaultValue={value === null || value === undefined ? undefined : String(value)}
      />
    </label>
    <Errors errors={errors} />
  </div>
);

const TextInput = ({
  id,
  name,
  label,
  type = "text",
  value,
  errors = [],
  className,
  errorClass,
  options: _options,
  prompt: _prompt,
  ...rest
}: InputProps): ReactElement => (
  <div className="fieldset mb-2">
    <label htmlFor={id}>
      {label !== undefined && <span className="label mb-1">{label}</span>}
      <input
        type={type}
        name={name}
        id={id}
        defaultValue={
          value === null || value === undefined || typeof value === "boolean" ? undefined : value
        }
        className={cx(
          className ?? "w-full input",
          errors.length > 0 && (errorClass ?? "input-error"),
        )}
        {...rest}
      />
    </label>
    <Errors errors={errors} />
  </div>
);

/** An input with a label and error messages. `type` selects a checkbox, a select, a textarea or an input. */
export const Input = (props: InputProps): ReactElement => {
  switch (props.type) {
    case "hidden":
      return (
        <input
          type="hidden"
          id={props.id}
          name={props.name}
          value={
            props.value === null || props.value === undefined ? undefined : String(props.value)
          }
        />
      );
    case "checkbox":
      return <Checkbox {...props} />;
    case "select":
      return <Select {...props} />;
    case "textarea":
      return <Textarea {...props} />;
    default:
      return <TextInput {...props} />;
  }
};
