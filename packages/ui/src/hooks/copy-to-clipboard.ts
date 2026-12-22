/**
 * CopyToClipboard: copies `data-copy-text` on click. The button shows the check icon for two
 * seconds. The `[data-copy-status]` live region directly after the button gets the message for a
 * screen reader. Without one, a `[data-copy-feedback]` ancestor can hold the live region. The
 * ancestor can also hold a visible `[data-copy-error]` message, which is hidden from a screen
 * reader because the live region has the same text. `data-copy-success` and `data-copy-failure` set
 * the messages.
 * On a click, a button with a `data-copy-snippet` id dispatches the `snippetCopiedEvent` usage
 * event, before the clipboard write. So the event has the consent state and the snippet id of the
 * click. The event carries the id and the install row, never the text. `copyTextFrom` gives the
 * same behaviour to a button whose text loads after the click.
 */
import {
  copyFeedbackDurationMs,
  createCopyOperationController,
  type CopyOutcome,
  type CopyText,
} from "./copy-operation-controller.ts";
import { dispatchSnippetCopied, snippetCopiedDetail } from "../lib/usage-events.ts";
import type { DomHook } from "./use-dom-hook.ts";

const statusSelector = "[data-copy-status]";

/** The live region of a button: its own region wins over the region of the feedback group. */
const statusOf = (button: HTMLElement, feedback: Element | null): Element | null => {
  const next = button.nextElementSibling;
  return next?.matches(statusSelector) === true
    ? next
    : (feedback?.querySelector(statusSelector) ?? null);
};

const feedbackElements = (button: HTMLElement) => {
  const feedback = button.closest("[data-copy-feedback]");
  return {
    checkIcon: button.querySelector("[data-check-icon]"),
    copyIcon: button.querySelector("[data-copy-icon]"),
    error: feedback?.querySelector("[data-copy-error]") ?? null,
    status: statusOf(button, feedback),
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

/**
 * Writes a text that loads after the click. Safari accepts a clipboard write only while the click
 * is active, so the write starts at once with a `ClipboardItem` that waits for the text. A browser
 * without `ClipboardItem` support writes the text when it is available.
 */
const writeLoaded = (clipboard: Clipboard, text: Promise<string>): Promise<void> => {
  const later = (): Promise<void> => text.then((value) => clipboard.writeText(value));
  if (typeof ClipboardItem !== "function" || typeof clipboard.write !== "function") {
    return later();
  }
  const blob = text.then((value) => new Blob([value], { type: "text/plain" }));
  // The browser can deny the write before it reads the blob. The rejection of `later` reports it.
  blob.catch(() => undefined);
  return clipboard.write([new ClipboardItem({ "text/plain": blob })]).catch(later);
};

const clipboardWriter = (): ((text: CopyText) => Promise<void>) | null => {
  const clipboard = navigator.clipboard;
  if (typeof clipboard?.writeText !== "function") {
    return null;
  }
  return (text) =>
    typeof text === "string" ? clipboard.writeText(text) : writeLoaded(clipboard, text);
};

const reportCopy = (button: HTMLElement): void => {
  const detail = snippetCopiedDetail(button);
  if (detail !== null) {
    dispatchSnippetCopied(button, detail);
  }
};

/** The copy behaviour with the text of `read`. A click calls `read` one time, in the click. */
export const copyTextFrom =
  (read: () => CopyText): DomHook<HTMLElement> =>
  (element) => {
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
      const text = read();
      // The controller reports a failed load. Without a clipboard it never reads the text.
      if (typeof text !== "string") {
        text.catch(() => undefined);
      }
      void controller.copy(text);
    };
    element.addEventListener("click", onClick);
    return () => {
      element.removeEventListener("click", onClick);
      controller.cancel();
    };
  };

/** The copy behaviour of a button with a fixed `data-copy-text`. */
export const copyToClipboard: DomHook<HTMLElement> = (element) =>
  copyTextFrom(() => element.dataset["copyText"] ?? "")(element);
