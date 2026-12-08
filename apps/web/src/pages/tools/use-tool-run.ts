/**
 * The progressive behaviour of a tool form. Without JavaScript the form
 * posts to the page. With JavaScript the hook sends the form through the
 * `runTool` server function, shows the loading state on the submit button,
 * and shows the result without a reload, as the LiveView did.
 */
import type { Locale } from "@isagentready/i18n";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { runTool } from "./run-tool.ts";
import { resultAfter } from "./result-after.ts";
import { requestFailedView, type ToolKind, type ToolView } from "./view.ts";

type ToolRun = {
  /** The view of the last submit: its form error or its failure. */
  readonly view: ToolView | null;
  /** The view whose result the page shows (`resultAfter`). */
  readonly resultView: ToolView | null;
  /**
   * True when the shown result is the answer to the last submit (or to the post of the server
   * render). False when a refused submit keeps an earlier result.
   */
  readonly fresh: boolean;
  readonly loading: boolean;
  /** The submit handler of a tool form. */
  readonly submit: (event: FormEvent<HTMLFormElement>) => void;
  /** Clears the view, as a change of the mode tab clears the form error. */
  readonly clear: () => void;
};

const formFields = (form: HTMLFormElement): ReadonlyArray<readonly [string, string]> =>
  [...new FormData(form).entries()].flatMap(([name, value]) =>
    typeof value === "string" ? [[name, value] as const] : [],
  );

/**
 * The loading state disables the submit button, so the browser moves the
 * focus to the body. After the answer the focus goes back to the element
 * that had it, as on the Phoenix page, where a refused submit kept it. The focus does not
 * scroll, so a result that the page moved into view stays in view.
 */
const restoreFocus = (focused: Element | null): void => {
  // The button is enabled again after the next render. A result that moved the focus to itself
  // in that render keeps it.
  requestAnimationFrame(() => {
    if (
      focused instanceof HTMLElement &&
      focused.isConnected &&
      (document.activeElement === null || document.activeElement === document.body)
    ) {
      focused.focus({ preventScroll: true });
    }
  });
};

export const useToolRun = (
  kind: ToolKind,
  locale: Locale,
  initial: ToolView | null,
  /** Called with each new view, for a page that keeps more state than the view. */
  onView: (view: ToolView) => void = () => undefined,
): ToolRun => {
  const [view, setView] = useState<ToolView | null>(initial);
  const [resultView, setResultView] = useState<ToolView | null>(initial);
  const [loading, setLoading] = useState(false);
  const latest = useRef(0);
  useEffect(
    () => () => {
      latest.current += 1;
    },
    [],
  );
  const run = async (
    fields: ReadonlyArray<readonly [string, string]>,
    focused: Element | null,
  ): Promise<void> => {
    const previous = resultView;
    latest.current += 1;
    const call = latest.current;
    setLoading(true);
    setView(null);
    setResultView(null);
    const result = await runTool({ data: { kind, locale, fields } }).catch(() => null);
    if (call !== latest.current) {
      return;
    }
    const next = result ?? requestFailedView(kind);
    setView(next);
    setResultView(resultAfter(previous, next));
    onView(next);
    setLoading(false);
    restoreFocus(focused);
  };
  return {
    view,
    resultView,
    fresh: resultView !== null && resultView === view,
    loading,
    submit: (event) => {
      event.preventDefault();
      void run(formFields(event.currentTarget), document.activeElement);
    },
    clear: () => {
      latest.current += 1;
      setLoading(false);
      setView(null);
      setResultView(null);
    },
  };
};
