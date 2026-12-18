/**
 * The state of a tool page with a fetch mode and a paste mode: the robots.txt
 * tester and the structured data validator. The mode toggle clears the last
 * result and its error, as the `tab_changed` event cleared `form_error`.
 */
import type { Locale } from "@isagentready/i18n";
import { useState } from "react";
import { isInputFailure, type FailureNotice } from "./copy.ts";
import { useToolRun } from "./use-tool-run.ts";
import type { RobotsView, StructuredDataView, ToolAction, ToolView, ViewFailure } from "./view.ts";

type Mode = "fetch" | "paste";

export type ModeView = RobotsView | StructuredDataView;

type Completed<V extends ModeView> = Extract<V["reply"], { readonly _tag: "Completed" }>["result"];

export type ModeTool<V extends ModeView> = {
  readonly mode: Mode;
  readonly changeMode: (next: string) => void;
  readonly loading: boolean;
  readonly submit: ReturnType<typeof useToolRun>["submit"];
  /** The values of the form that the visitor posted last. */
  readonly input: V["input"] | undefined;
  readonly notice: FailureNotice | null;
  /** True when the visitor must correct the field of the last submit. */
  readonly invalid: boolean;
  readonly result: Completed<V> | null;
  /** The values of the form that gave `result`. A refused submit keeps them. */
  readonly resultInput: V["input"] | undefined;
  /** True when `result` answers the last submit, not an earlier one. */
  readonly fresh: boolean;
};

const failureOf = (reply: ModeView["reply"]): ViewFailure | null => {
  switch (reply._tag) {
    case "Completed":
      return null;
    case "Failed":
      return reply.failure;
    default:
      return reply;
  }
};

export const useModeTool = <V extends ModeView>(
  kind: V["kind"],
  locale: Locale,
  initial: ToolView | null,
  select: (view: ToolView | null) => V | null,
  noticeOf: (failure: ViewFailure, action: ToolAction, url: string) => FailureNotice,
): ModeTool<V> => {
  const tool = useToolRun(kind, locale, initial);
  const first = select(initial);
  const [mode, setMode] = useState<Mode>(first?.input.action === "paste" ? "paste" : "fetch");
  const view = select(tool.view);
  const input = view?.input ?? first?.input;
  const failure = view === null ? null : failureOf(view.reply);
  const shown = select(tool.resultView);
  const result: Completed<V> | null =
    shown !== null && shown.reply._tag === "Completed" ? shown.reply.result : null;
  return {
    mode,
    changeMode: (next) => {
      setMode(next === "paste" ? "paste" : "fetch");
      tool.clear();
    },
    loading: tool.loading,
    submit: tool.submit,
    input,
    notice:
      failure === null ? null : noticeOf(failure, view?.input.action ?? "fetch", input?.url ?? ""),
    invalid: failure !== null && isInputFailure(failure),
    result,
    resultInput: result === null ? undefined : shown?.input,
    fresh: tool.fresh,
  };
};
