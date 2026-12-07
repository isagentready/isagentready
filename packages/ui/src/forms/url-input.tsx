import { useEffect, useRef, type ComponentPropsWithoutRef, type ReactElement } from "react";
import { urlInputFavicon } from "../hooks/url-input-favicon.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import { cx } from "../lib/cx.ts";
import {
  errorRing,
  fieldAria,
  fieldFocusClass,
  fieldId,
  FieldLabel,
  FormError,
  HelperText,
  iconSizes,
  type FieldSize,
} from "./shared.tsx";

export type UrlInputProps = Omit<
  ComponentPropsWithoutRef<"input">,
  "className" | "size" | "value" | "defaultValue" | "type"
> & {
  readonly value?: string | null | undefined;
  readonly label?: string | undefined;
  readonly helperText?: string | undefined;
  readonly size?: FieldSize | undefined;
  readonly error?: string | undefined;
  readonly className?: string | undefined;
  /** Replaces the classes of the input element, for example in a compound field. */
  readonly inputClass?: string | undefined;
};

const sizes: Readonly<Record<FieldSize, string>> = {
  sm: "h-9 pl-9 pr-3.5 text-sm",
  md: "h-11 pl-11 pr-4 text-sm",
  lg: "h-14 pl-12 pr-5 text-base",
};
const faviconSizes: Readonly<Record<FieldSize, string>> = {
  sm: "size-5",
  md: "size-6",
  lg: "size-7",
};
const faviconImages: Readonly<Record<FieldSize, string>> = {
  sm: "size-4",
  md: "size-5",
  lg: "size-5",
};

/**
 * A URL input with a favicon preview of the typed domain. The preview needs a stable `id` or
 * `name`. Without one, the input has no preview.
 */
export const UrlInput = ({
  id,
  name,
  value,
  label,
  placeholder = "https://example.com",
  helperText,
  size = "md",
  error,
  className,
  inputClass,
  ...rest
}: UrlInputProps): ReactElement => {
  const ref = useRef<HTMLDivElement>(null);
  const inputId = fieldId(id, name);
  useEffect(() => mountOn(ref, urlInputFavicon), [inputId]);
  return (
    <div className={cx("space-y-1.5", className)}>
      <FieldLabel label={label} htmlFor={inputId} />
      <div
        ref={inputId === null ? undefined : ref}
        id={inputId === null ? undefined : `${inputId}-hook`}
        className="relative"
      >
        <span
          className={cx(
            "absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none",
            "flex items-center justify-center",
            faviconSizes[size],
          )}
        >
          <img
            alt=""
            className={cx("hidden object-contain rounded-sm", faviconImages[size])}
            data-favicon-img=""
          />
          <span
            className={cx("ph-globe text-base-content/40", iconSizes[size])}
            data-favicon-icon=""
          />
          <span
            className="hidden font-bold text-base-content/50 text-xs leading-none"
            data-favicon-initial=""
          />
        </span>
        <input
          type="text"
          id={inputId ?? undefined}
          name={name}
          defaultValue={value ?? undefined}
          placeholder={placeholder}
          {...fieldAria(inputId, helperText, error)}
          inputMode="url"
          data-url-input=""
          className={
            inputClass ??
            cx(
              "w-full bg-base-200 text-base-content placeholder-base-content/40",
              "border border-base-content/8 hover:border-base-content/20",
              "transition-all duration-200 rounded-full",
              "focus:border-primary/40 focus:bg-base-200",
              fieldFocusClass,
              sizes[size],
              errorRing(error),
            )
          }
          {...rest}
        />
      </div>
      <HelperText id={inputId} text={helperText} className="text-sm text-base-content/70" />
      <FormError id={inputId} error={error} />
    </div>
  );
};
