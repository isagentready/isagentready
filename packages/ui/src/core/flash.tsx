import { m } from "@isagentready/i18n";
import { useState, type ComponentPropsWithoutRef, type ReactElement, type ReactNode } from "react";
import { cx } from "../lib/cx.ts";
import { Icon } from "./icon.tsx";

export type FlashKind = "info" | "error";

export type FlashProps = Omit<
  ComponentPropsWithoutRef<"div">,
  "className" | "children" | "title"
> & {
  readonly kind: FlashKind;
  readonly title?: string | undefined;
  /** Renders in document flow instead of a fixed corner toast. */
  readonly inline?: boolean | undefined;
  readonly className?: string | undefined;
  /** The message. Without it, the flash does not render. */
  readonly children?: ReactNode;
  /** Called after a click hides the flash, for example to clear it on the server. */
  readonly onClear?: ((kind: FlashKind) => void) | undefined;
};

type InlineFlashProps = Omit<FlashProps, "inline" | "onClear"> & {
  readonly onDismiss: () => void;
};

const InlineFlash = ({
  kind,
  title,
  className,
  children,
  onDismiss,
  id,
  ...rest
}: InlineFlashProps): ReactElement => {
  const isInfo = kind === "info";
  return (
    <div
      id={id}
      role="alert"
      className={cx(
        "flex items-center gap-3 rounded-xl border px-4 py-3 text-sm text-base-content",
        isInfo ? "border-info/25 bg-info/10" : "border-error/25 bg-error/10",
        className,
      )}
      {...rest}
    >
      <Icon
        name={isInfo ? "ph-info-bold" : "ph-warning-circle-bold"}
        className={cx("size-5 shrink-0", isInfo ? "text-info" : "text-error")}
      />
      <div className="min-w-0 flex-1">
        {title !== undefined && <p className="font-semibold">{title}</p>}
        <p>{children}</p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-base-content/65 transition-colors hover:bg-base-content/[0.08] hover:text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        aria-label={m.default_close_2febc529()}
      >
        <Icon name="ph-x-bold" className="size-4" />
      </button>
    </div>
  );
};

/** A flash notice. A click hides it. */
export const Flash = ({
  kind,
  title,
  inline = false,
  className,
  children,
  onClear,
  id,
  ...rest
}: FlashProps): ReactElement | null => {
  const [visible, setVisible] = useState(true);
  if (!visible || children === undefined || children === null || children === "") {
    return null;
  }
  const dismiss = (): void => {
    setVisible(false);
    onClear?.(kind);
  };
  if (inline) {
    return (
      <InlineFlash
        kind={kind}
        title={title}
        className={className}
        id={id}
        onDismiss={dismiss}
        {...rest}
      >
        {children}
      </InlineFlash>
    );
  }
  return (
    <div
      id={id ?? `flash-${kind}`}
      role="alert"
      className={cx("toast toast-top toast-end z-50", className)}
      onClick={dismiss}
      {...rest}
    >
      <div
        className={cx(
          "alert w-80 sm:w-96 max-w-80 sm:max-w-96 text-wrap",
          kind === "info" && "alert-info",
          kind === "error" && "alert-error",
        )}
      >
        {kind === "info" && <Icon name="ph-info" className="size-5 shrink-0" />}
        {kind === "error" && <Icon name="ph-warning-circle" className="size-5 shrink-0" />}
        <div>
          {title !== undefined && <p className="font-semibold">{title}</p>}
          <p>{children}</p>
        </div>
        <div className="flex-1" />
        <button
          type="button"
          className="group self-start cursor-pointer"
          aria-label={m.default_close_2febc529()}
        >
          <Icon name="ph-x" className="size-5 opacity-40 group-hover:opacity-70" />
        </button>
      </div>
    </div>
  );
};
