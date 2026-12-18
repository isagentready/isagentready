/** The inputs of the monitoring forms. */
import type { ReactElement } from "react";
import { fieldSurface } from "./parts.tsx";

const inputModes = { url: "url", email: "email", password: undefined } as const;

const fieldSizes = {
  lg: "h-[52px] gap-2.5 px-3.5 text-[15px] leading-5",
  md: "h-11 gap-2 px-3 text-sm leading-[18px]",
  card: "h-12 gap-2 px-3.5 text-sm leading-[18px]",
} as const;

const boxBorders = {
  valid:
    "border border-[var(--field-border)] focus-within:border-primary focus-within:shadow-[0_0_0_1px_var(--color-primary)]",
  invalid: "border-2 border-score-low-text",
} as const;

/** The error and the note below an input. The input names them in `aria-describedby`. */
const FieldMessages = ({
  id,
  error,
  note,
}: {
  readonly id: string;
  readonly error: string | undefined;
  readonly note: string | undefined;
}): ReactElement => (
  <>
    {error !== undefined && (
      <p
        id={`${id}-error`}
        role="alert"
        className="text-[13px] leading-[18px] font-semibold text-score-low-text"
      >
        {error}
      </p>
    )}
    {note !== undefined && (
      <p id={`${id}-note`} className="text-[13px] leading-[18px] text-muted">
        {note}
      </p>
    )}
  </>
);

/** The ids of the messages that the input has, or `undefined` without one. */
const describedBy = (
  id: string,
  error: string | undefined,
  note: string | undefined,
): string | undefined => {
  const ids = [
    ...(error === undefined ? [] : [`${id}-error`]),
    ...(note === undefined ? [] : [`${id}-note`]),
  ];
  return ids.length === 0 ? undefined : ids.join(" ");
};

/** An input of a monitoring form with its label, its note and its error. */
export const TextField = ({
  id,
  name,
  type,
  label,
  icon,
  size,
  value,
  error,
  placeholder,
  note,
  autoComplete = type,
}: {
  readonly id: string;
  readonly name: string;
  readonly type: keyof typeof inputModes;
  readonly label: string;
  readonly icon?: string;
  readonly size: keyof typeof fieldSizes;
  readonly value: string;
  readonly error: string | undefined;
  readonly placeholder?: string;
  readonly note?: string;
  readonly autoComplete?: string;
}): ReactElement => {
  const border = boxBorders[error === undefined ? "valid" : "invalid"];
  return (
    <div className={`flex min-w-0 flex-col ${size === "lg" ? "gap-2" : "gap-1.5"}`}>
      <label htmlFor={id} className="text-[13px] leading-4 font-semibold text-base-content">
        {label}
      </label>
      <div
        className={`flex w-full min-w-0 items-center rounded-[12px] transition-[border-color,box-shadow] ${fieldSurface} ${border} ${fieldSizes[size]}`}
      >
        {icon !== undefined && (
          <span className={`${icon} size-[17px] shrink-0 text-muted`} aria-hidden="true" />
        )}
        <input
          id={id}
          name={name}
          type={type}
          defaultValue={value === "" ? undefined : value}
          placeholder={placeholder}
          required
          autoComplete={autoComplete}
          inputMode={inputModes[type]}
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={describedBy(id, error, note)}
          className="h-full min-w-0 flex-1 bg-transparent font-medium text-base-content outline-none placeholder:text-muted max-sm:text-base"
        />
      </div>
      <FieldMessages id={id} error={error} note={note} />
    </div>
  );
};
