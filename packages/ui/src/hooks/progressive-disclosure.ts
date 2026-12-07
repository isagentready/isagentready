/**
 * ProgressiveDisclosure: a `<details>` that asks for its content the first time it opens. The
 * loading notice shows while the content loads. `data-event` names the request and `data-payload`
 * holds its JSON payload.
 */
import type { DomHook } from "./use-dom-hook.ts";

export type MaterializeRequest = (event: string, payload: unknown) => void;

const payloadOf = (encoded: string | undefined): Promise<unknown> =>
  Promise.resolve(encoded ?? "{}")
    .then((text): unknown => JSON.parse(text))
    .catch(() => ({}));

export const progressiveDisclosure =
  (request: MaterializeRequest): DomHook<HTMLDetailsElement> =>
  (element) => {
    let requested = false;
    const load = (): void => {
      const event = element.dataset["event"];
      if (!element.open || requested || event === undefined) {
        return;
      }
      requested = true;
      void payloadOf(element.dataset["payload"]).then((payload) => request(event, payload));
    };
    element.querySelector("[data-category-loading]")?.removeAttribute("hidden");
    element.setAttribute("aria-busy", "true");
    element.addEventListener("toggle", load);
    load();
    return () => element.removeEventListener("toggle", load);
  };
