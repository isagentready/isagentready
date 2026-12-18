/**
 * A form that asks for a confirmation. Without JavaScript the button posts directly. With
 * JavaScript a dialog opens first: focus starts on the safe choice, and Escape closes it.
 */
import { type ComponentProps, type ReactElement, useId, useRef } from "react";
import { ActionButton, sectionTitle } from "./parts.tsx";

type Trigger = Pick<
  ComponentProps<typeof ActionButton>,
  "id" | "tone" | "size" | "className" | "aria-describedby"
> & { readonly label: string };

export const ConfirmForm = ({
  action,
  fields,
  heading,
  body,
  confirm,
  keep,
  trigger,
}: {
  readonly action: string;
  /** The hidden fields of the post. */
  readonly fields: Readonly<Record<string, string>>;
  readonly heading: string;
  readonly body: string;
  readonly confirm: string;
  readonly keep: string;
  /** The button that opens the dialog. */
  readonly trigger: Trigger;
}): ReactElement => {
  const ref = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const { label, ...opener } = trigger;
  const hidden = Object.entries(fields).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));
  return (
    <>
      <form method="post" action={action}>
        {hidden}
        <ActionButton
          {...opener}
          type="submit"
          aria-haspopup="dialog"
          onClick={(event) => {
            event.preventDefault();
            ref.current?.showModal();
          }}
        >
          {label}
        </ActionButton>
      </form>
      <dialog
        ref={ref}
        aria-labelledby={headingId}
        className="m-auto w-[calc(100%-2.5rem)] max-w-[460px] rounded-[20px] border border-border bg-base-200 p-6 font-body text-base-content shadow-[0_24px_48px_-24px_#16181f40] backdrop:bg-black/50 sm:p-8"
      >
        <div className="flex flex-col gap-5">
          <h2 id={headingId} className={`${sectionTitle} sm:text-[28px]! sm:leading-[34px]!`}>
            {heading}
          </h2>
          <p className="text-base leading-[26px]">{body}</p>
          <div className="flex flex-wrap gap-2.5 pt-2">
            <form method="post" action={action}>
              {hidden}
              <ActionButton type="submit" tone="danger" className="px-5!">
                {confirm}
              </ActionButton>
            </form>
            <form method="dialog">
              <ActionButton
                type="submit"
                tone="accent"
                className="border-2! px-5! font-semibold! text-base-content!"
                autoFocus
              >
                {keep}
              </ActionButton>
            </form>
          </div>
        </div>
      </dialog>
    </>
  );
};
