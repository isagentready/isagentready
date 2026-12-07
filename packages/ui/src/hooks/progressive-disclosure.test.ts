// @vitest-environment happy-dom
import { expect, test } from "vite-plus/test";
import { progressiveDisclosure } from "./progressive-disclosure.ts";

type Request = { readonly event: string; readonly payload: unknown };

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const disclosure = (open: boolean): HTMLDetailsElement => {
  const details = document.createElement("details");
  details.open = open;
  details.dataset["event"] = "materialize_category";
  details.dataset["payload"] = '{"category":"discovery"}';
  const loading = document.createElement("p");
  loading.setAttribute("data-category-loading", "");
  loading.hidden = true;
  details.appendChild(loading);
  return details;
};

const setup = (
  open: boolean,
): {
  readonly details: HTMLDetailsElement;
  readonly requests: Array<Request>;
  readonly stop: () => void;
} => {
  const details = disclosure(open);
  const requests: Array<Request> = [];
  const stop = progressiveDisclosure((event, payload) => requests.push({ event, payload }))(
    details,
  );
  return { details, requests, stop };
};

const materialize: Request = { event: "materialize_category", payload: { category: "discovery" } };

test("requests the content only on the first open of the details", async () => {
  const { details, requests } = setup(false);
  await flush();
  expect(requests).toEqual([]);
  expect(details.querySelector("[data-category-loading]")?.hasAttribute("hidden")).toBe(false);
  expect(details.getAttribute("aria-busy")).toBe("true");
  details.open = true;
  details.dispatchEvent(new Event("toggle"));
  details.dispatchEvent(new Event("toggle"));
  await flush();
  expect(requests).toEqual([materialize]);
});

test("requests the content of details that is open when the hook starts", async () => {
  const { requests } = setup(true);
  await flush();
  expect(requests).toEqual([materialize]);
});

test("sends an empty payload when the payload is not valid JSON", async () => {
  const details = disclosure(true);
  details.dataset["payload"] = "{";
  const requests: Array<Request> = [];
  progressiveDisclosure((event, payload) => requests.push({ event, payload }))(details);
  await flush();
  expect(requests).toEqual([{ event: "materialize_category", payload: {} }]);
});

test("stops to listen after the cleanup", async () => {
  const { details, requests, stop } = setup(false);
  stop();
  details.open = true;
  details.dispatchEvent(new Event("toggle"));
  await flush();
  expect(requests).toEqual([]);
});
