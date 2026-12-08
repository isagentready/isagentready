/**
 * CopyToClipboard: copies `data-copy-text` on click. The button shows the check icon for two
 * seconds. A `[data-copy-feedback]` ancestor can hold a `[data-copy-status]` live region and a
 * `[data-copy-error]` message. `data-copy-success` and `data-copy-failure` set the messages.
 * On a click, a button with a `data-copy-snippet` id dispatches the `snippetCopiedEvent` usage
 * event, before the clipboard write. So the event has the consent state and the snippet id of the
 * click. The event carries the id and the install row, never the text.
 */
import {
  copyFeedbackDurationMs,
  createCopyOperationController,
  type CopyOutcome,
} from "./copy-operation-controller.ts";
import { dispatchSnippetCopied, snippetCopiedDetail } from "../lib/usage-events.ts";
import type { DomHook } from "./use-dom-hook.ts";

const feedbackElements = (button: HTMLElement) => {
  const feedback = button.closest("[data-copy-feedback]");
  return {
    checkIcon: button.querySelector("[data-check-icon]"),
    copyIcon: button.querySelector("[data-copy-icon]"),
    error: feedback?.querySelector("[data-copy-error]") ?? null,
    status: feedback?.querySelector("[data-copy-status]") ?? null,
  };
};

const resetFeedback = (button: HTMLElement): void => {
  const { checkIcon, copyIcon, error, status } = feedbackElements(button);
  if (status !== null) {
    status.textContent = "";
  }
  if (error !== null) {
    error.textContent = "";
    error.classList.add("hidden");
  }
  copyIcon?.classList.remove("hidden");
  checkIcon?.classList.add("hidden");
  button.classList.remove("copied");
};

const renderFeedback = (button: HTMLElement, outcome: CopyOutcome): void => {
  const { checkIcon, copyIcon, error, status } = feedbackElements(button);
  const success = outcome === "success";
  const message = success
    ? (button.dataset["copySuccess"] ?? "Copied")
    : (button.dataset["copyFailure"] ?? "Could not copy");
  if (status !== null) {
    status.textContent = message;
  }
  if (error !== null) {
    error.textContent = success ? "" : message;
    error.classList.toggle("hidden", success);
  }
  copyIcon?.classList.toggle("hidden", success);
  checkIcon?.classList.toggle("hidden", !success);
  button.classList.toggle("copied", success);
};

const clipboardWriter = (): ((text: string) => Promise<void>) | null =>
  typeof navigator.clipboard?.writeText === "function"
    ? (text) => navigator.clipboard.writeText(text)
    : null;

const reportCopy = (button: HTMLElement): void => {
  const detail = snippetCopiedDetail(button);
  if (detail !== null) {
    dispatchSnippetCopied(button, detail);
  }
};

export const copyToClipboard: DomHook<HTMLElement> = (element) => {
  const controller = createCopyOperationController({
    announce: (outcome) => renderFeedback(element, outcome),
    write: clipboardWriter(),
    clear: () => resetFeedback(element),
    schedule: (callback, duration) => setTimeout(callback, duration),
    cancelSchedule: (timer) => clearTimeout(timer),
    feedbackDurationMs: copyFeedbackDurationMs,
  });
  const onClick = (): void => {
    resetFeedback(element);
    reportCopy(element);
    void controller.copy(element.dataset["copyText"] ?? "");
  };
  element.addEventListener("click", onClick);
  return () => {
    element.removeEventListener("click", onClick);
    controller.cancel();
  };
};
