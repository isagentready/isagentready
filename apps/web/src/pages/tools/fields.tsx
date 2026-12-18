/**
 * The form parts of the tool pages: a labelled field, a labelled text area, the submit button,
 * the sample buttons, and the card with a fetch form and a paste form behind a mode toggle.
 */
import { m } from "@isagentready/i18n";
import { Tabs } from "@isagentready/ui/atoms/tabs";
import { Button } from "@isagentready/ui/core/button";
import { useState, type ComponentPropsWithoutRef, type ReactElement, type ReactNode } from "react";
import { toolCardClass, ToolFailureCallout, ToolFormError } from "./parts.tsx";
import type { ModeTool, ModeView } from "./use-mode-tool.ts";

const labelClass =
  "text-[13px] leading-4 font-semibold text-base-content sm:text-sm sm:leading-[18px]";

/** The edge and the surface of each field. The focus state has a wider edge and a soft ring. */
const fieldClass = [
  "w-full min-w-0 rounded-[12px] border border-(--field-border) bg-white text-base-content",
  "placeholder:text-base-content/65 dark:bg-base-100",
  "transition-[border-color,box-shadow] duration-150 outline-hidden",
  "focus:border-primary focus:shadow-[inset_0_0_0_1px_var(--color-primary),0_0_0_3px_color-mix(in_oklab,var(--color-primary)_18%,transparent)]",
  "aria-invalid:border-[1.5px] aria-invalid:border-score-low-text",
].join(" ");

/** `form` is a field of a submit form. `editor` is a smaller field of the llms.txt editor. */
const inputSizes = {
  form: "h-11 px-3 text-[15px] sm:h-[52px] sm:px-4 sm:text-base",
  editor: "h-11 px-3 text-[15px] sm:h-12 sm:px-3.5",
} as const;

const invalidProps = (
  errorId: string | undefined,
): { readonly "aria-invalid"?: "true"; readonly "aria-describedby"?: string } =>
  errorId === undefined ? {} : { "aria-invalid": "true", "aria-describedby": errorId };

type FieldProps = {
  readonly id: string;
  readonly label: string;
  /** The id of the error text, when the value of the field is not valid. */
  readonly errorId?: string | undefined;
  readonly className?: string | undefined;
};

export const ToolField = ({
  id,
  label,
  errorId,
  className = "",
  size = "form",
  mono = false,
  ...rest
}: FieldProps &
  Omit<ComponentPropsWithoutRef<"input">, "id" | "size" | "className"> & {
    readonly size?: keyof typeof inputSizes | undefined;
    readonly mono?: boolean | undefined;
  }): ReactElement => (
  <div className={`flex min-w-0 flex-col gap-1.5 sm:gap-2 ${className}`}>
    <label htmlFor={id} className={labelClass}>
      {label}
    </label>
    <input
      type="text"
      id={id}
      {...invalidProps(errorId)}
      className={`${fieldClass} ${inputSizes[size]} ${mono ? "font-mono max-sm:text-[13px] sm:text-[15px]" : "font-medium"}`}
      {...rest}
    />
  </div>
);

/** A text area that grows with its text. `rows` is the height in a browser that cannot do this. */
export const ToolTextArea = ({
  id,
  label,
  errorId,
  className = "",
  ...rest
}: FieldProps & Omit<ComponentPropsWithoutRef<"textarea">, "id" | "className">): ReactElement => (
  <div className="flex min-w-0 flex-col gap-1.5 sm:gap-2">
    <label htmlFor={id} className={labelClass}>
      {label}
    </label>
    <textarea
      id={id}
      {...invalidProps(errorId)}
      className={`block resize-y field-sizing-content ${fieldClass} ${className}`}
      {...rest}
    />
  </div>
);

const ToolSubmit = ({
  loading,
  children,
}: {
  readonly loading: boolean;
  readonly children: ReactNode;
}): ReactElement => (
  <Button
    type="submit"
    variant="primary"
    shape="default"
    loading={loading}
    className="h-12 w-full shrink-0 text-[15px] leading-[18px] font-semibold disabled:bg-primary/70 disabled:text-primary-content sm:h-[52px] sm:w-auto sm:px-8 sm:font-bold"
  >
    {children}
  </Button>
);

export type ToolSample = {
  readonly id: string;
  readonly label: string;
  readonly body: string;
};

type SampleAttribute = "data-robots-sample" | "data-schema-sample";

const sampleClass = (active: boolean): string =>
  [
    "cursor-pointer rounded-full border bg-base-100 px-3 py-1.5 text-xs leading-4 font-medium",
    "text-base-content transition-colors duration-150 hover:border-primary pointer-coarse:min-h-11",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
    active ? "border-primary" : "border-base-content/12",
  ].join(" ");

/** The buttons that fill the paste field with a sample. */
const SampleBar = ({
  samples,
  attribute,
  active,
  onSelect,
}: {
  readonly samples: ReadonlyArray<ToolSample>;
  readonly attribute: SampleAttribute;
  readonly active: string | null;
  readonly onSelect: (sample: ToolSample) => void;
}): ReactElement => (
  <div className="flex flex-wrap items-center gap-2">
    <span className="text-[13px] leading-[18px] font-medium text-muted">
      {m.web_try_a_sample_07736717()}
    </span>
    {samples.map((sample) => (
      <button
        key={sample.id}
        type="button"
        {...{ [attribute]: sample.id }}
        aria-pressed={sample.id === active}
        className={sampleClass(sample.id === active)}
        onClick={() => onSelect(sample)}
      >
        {sample.label}
      </button>
    ))}
  </div>
);

type PasteField = {
  readonly label: string;
  readonly placeholder: string;
  readonly samples: ReadonlyArray<ToolSample>;
  readonly attribute: SampleAttribute;
  /** The text size on a phone. */
  readonly className: string;
};

type SampleState = {
  /** A new key mounts the text area again, so it takes the text of the sample. */
  readonly key: number;
  readonly body: string;
  /** The sample that the field holds without an edit. */
  readonly active: string | null;
};

const PasteBody = ({
  field,
  initial,
  errorId,
}: {
  readonly field: PasteField;
  readonly initial: string;
  readonly errorId: string | undefined;
}): ReactElement => {
  const [state, setState] = useState<SampleState>({ key: 0, body: initial, active: null });
  return (
    <>
      <SampleBar
        samples={field.samples}
        attribute={field.attribute}
        active={state.active}
        onSelect={(sample) =>
          setState({ key: state.key + 1, body: sample.body, active: sample.id })
        }
      />
      <ToolTextArea
        key={state.key}
        id="paste_body"
        name="paste[body]"
        defaultValue={state.body}
        label={field.label}
        errorId={errorId}
        rows={10}
        placeholder={field.placeholder}
        spellCheck={false}
        className={`max-h-[32rem] min-h-[156px] p-3 font-mono sm:min-h-[250px] sm:px-4 sm:py-3.5 sm:text-sm sm:leading-[22px] ${field.className}`}
        onChange={() => {
          if (state.active !== null) {
            setState({ ...state, active: null });
          }
        }}
      />
    </>
  );
};

const tabsClass = [
  "self-stretch bg-base-300! sm:self-start [&_button]:leading-4 sm:[&_button]:leading-[18px]",
  "max-sm:[&_button]:flex-auto max-sm:[&_button]:justify-center max-sm:[&_button]:px-2 max-sm:[&_button]:text-[13px]",
  "[&_button]:font-medium [&_button[aria-checked=true]]:font-semibold",
  "[&_button[aria-checked=false]]:text-muted",
].join(" ");

const rowClass = "flex flex-col gap-3.5 sm:flex-row sm:items-end sm:gap-4";

/**
 * The card of a tool with a fetch mode and a paste mode. `name` is the prefix of each id:
 * `<name>-mode-tabs`, `<name>-fetch-form`, `<name>-paste-form` and `<name>-form-error`.
 */
export const ModeToolCard = <V extends ModeView>({
  name,
  tool,
  sourceLabel,
  fetchLabel,
  pasteLabel,
  submitLabel,
  fetchFields,
  pasteField,
  pasteFields,
}: {
  readonly name: "robots" | "schema";
  readonly tool: ModeTool<V>;
  readonly sourceLabel: string;
  readonly fetchLabel: string;
  readonly pasteLabel: string;
  readonly submitLabel: string;
  /** The fields of the fetch form. The argument is the error id of the URL field. */
  readonly fetchFields: (errorId: string | undefined) => ReactNode;
  readonly pasteField: PasteField;
  /** The fields next to the submit button of the paste form. */
  readonly pasteFields?: ReactNode;
}): ReactElement => {
  const errorId = tool.invalid ? `${name}-form-error` : undefined;
  const submit = <ToolSubmit loading={tool.loading}>{submitLabel}</ToolSubmit>;
  return (
    <div className="flex flex-col gap-4">
      <div className={`flex flex-col gap-3.5 sm:gap-5 ${toolCardClass}`}>
        <Tabs
          id={`${name}-mode-tabs`}
          mode="toggle"
          wrap
          ariaLabel={sourceLabel}
          tabs={[
            { id: "fetch", label: fetchLabel },
            { id: "paste", label: pasteLabel },
          ]}
          active={tool.mode}
          onChange={tool.changeMode}
          className={tabsClass}
        />
        {tool.mode === "fetch" ? (
          <form id={`${name}-fetch-form`} method="post" onSubmit={tool.submit} className={rowClass}>
            <input type="hidden" name="_action" value="fetch" />
            {fetchFields(errorId)}
            {submit}
          </form>
        ) : (
          <form
            id={`${name}-paste-form`}
            method="post"
            onSubmit={tool.submit}
            className="flex flex-col gap-3.5 sm:gap-4"
          >
            <input type="hidden" name="_action" value="paste" />
            <PasteBody
              field={pasteField}
              initial={tool.input?.action === "paste" ? tool.input.body : ""}
              errorId={errorId}
            />
            <div className={rowClass}>
              {pasteFields}
              {submit}
            </div>
          </form>
        )}
        <ToolFormError id={`${name}-form`} notice={tool.notice} />
      </div>
      <ToolFailureCallout id={`${name}-error`} notice={tool.notice} />
    </div>
  );
};
