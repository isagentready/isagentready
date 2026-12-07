import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { Eyebrow } from "../atoms/eyebrow.tsx";
import { cx } from "../lib/cx.ts";
import { describedBy, FormError, HelperText } from "./shared.tsx";

export type FileUploadProps = Omit<
  ComponentPropsWithoutRef<"input">,
  "className" | "type" | "id"
> & {
  /** The id of the file input. */
  readonly id: string;
  readonly label: string;
  readonly helperText?: string | undefined;
  /** The translated errors. The first one shows. */
  readonly errors?: ReadonlyArray<string> | undefined;
  /** The names of the chosen files. */
  readonly files?: ReadonlyArray<string> | undefined;
  readonly className?: string | undefined;
};

/** A labelled file input. The caller translates the errors, so the component holds no copy. */
export const FileUpload = ({
  id,
  label,
  helperText,
  errors = [],
  files = [],
  className,
  ...rest
}: FileUploadProps): ReactElement => {
  const error = errors[0];
  return (
    <div className={cx("space-y-1.5", className)}>
      <Eyebrow as="label" tone="muted" htmlFor={id}>
        {label}
      </Eyebrow>
      <input
        type="file"
        id={id}
        aria-describedby={describedBy(id, helperText, error)}
        aria-invalid={error === undefined ? undefined : "true"}
        className={cx(
          "file-input file-input-sm w-full rounded-2xl border-base-content/8 bg-base-200",
          error !== undefined && "file-input-error",
        )}
        {...rest}
      />
      {files.map((file) => (
        <p key={file} className="flex items-center gap-1.5 text-sm text-base-content/70">
          <span className="ph-file-csv size-4" aria-hidden="true" />
          <span className="truncate">{file}</span>
        </p>
      ))}
      <HelperText id={id} text={helperText} />
      <FormError id={id} error={error} />
    </div>
  );
};
