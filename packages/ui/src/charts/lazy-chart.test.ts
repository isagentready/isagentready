// @vitest-environment happy-dom
import { expect, test } from "vite-plus/test";
import { startLazyChart, type Mount } from "./lazy-chart.ts";

type Load = {
  readonly promise: Promise<Mount>;
  readonly resolve: (mount: Mount) => void;
  readonly reject: (reason: Error) => void;
};

const deferredLoad = (): Load => {
  const handlers: { resolve: (mount: Mount) => void; reject: (reason: Error) => void } = {
    resolve: () => undefined,
    reject: () => undefined,
  };
  const promise = new Promise<Mount>((resolve, reject) => {
    handlers.resolve = resolve;
    handlers.reject = reject;
  });
  return {
    promise,
    resolve: (mount) => handlers.resolve(mount),
    reject: (reason) => handlers.reject(reason),
  };
};

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** A renderer that records its mounts and its unmounts with the config at that moment. */
const recorder = (): { readonly events: Array<string>; readonly mount: Mount } => {
  const events: Array<string> = [];
  return {
    events,
    mount: (element) => {
      events.push(`mount:${element.dataset["config"] ?? ""}`);
      return () => events.push("unmount");
    },
  };
};

const chart = (): HTMLElement => {
  const element = document.createElement("div");
  element.dataset["config"] = "first";
  return element;
};

test("mounts the renderer once after a delayed import", async () => {
  const load = deferredLoad();
  const { events, mount } = recorder();
  startLazyChart(chart(), () => load.promise);
  load.resolve(mount);
  await flush();
  expect(events).toEqual(["mount:first"]);
});

test("mounts the renderer with the newest config when the import resolves", async () => {
  const load = deferredLoad();
  const { events, mount } = recorder();
  const element = chart();
  startLazyChart(element, () => load.promise);
  element.dataset["config"] = "third";
  load.resolve(mount);
  await flush();
  expect(events).toEqual(["mount:third"]);
});

test("does not mount a renderer after the chart stopped", async () => {
  const load = deferredLoad();
  const { events, mount } = recorder();
  const stop = startLazyChart(chart(), () => load.promise);
  stop();
  load.resolve(mount);
  await flush();
  expect(events).toEqual([]);
});

test("reports one bounded error when the renderer import fails", async () => {
  const load = deferredLoad();
  const errors: Array<string> = [];
  const element = chart();
  startLazyChart(element, () => load.promise, {
    name: "RadarChart",
    onError: (message) => errors.push(message),
  });
  load.reject(new Error("secret dynamic import detail"));
  await flush();
  expect(errors).toEqual(["Unable to load RadarChart renderer"]);
  expect(element.dataset["config"]).toBe("first");
});

test("unmounts the renderer once when the chart stops twice", async () => {
  const { events, mount } = recorder();
  const stop = startLazyChart(chart(), () => Promise.resolve(mount));
  await flush();
  stop();
  stop();
  expect(events).toEqual(["mount:first", "unmount"]);
});

test("waits for the closed details around the chart before it loads the renderer", async () => {
  const details = document.createElement("details");
  const element = chart();
  details.appendChild(element);
  document.body.appendChild(details);
  const { events, mount } = recorder();
  let loads = 0;
  startLazyChart(
    element,
    () => {
      loads += 1;
      return Promise.resolve(mount);
    },
    { wait: true },
  );
  element.dataset["config"] = "current";
  await flush();
  expect(loads).toBe(0);
  details.open = true;
  details.dispatchEvent(new Event("toggle"));
  details.dispatchEvent(new Event("toggle"));
  await flush();
  expect(loads).toBe(1);
  expect(events).toEqual(["mount:current"]);
  details.remove();
});

test("loads at once when the chart has no details around it", async () => {
  const { events, mount } = recorder();
  startLazyChart(chart(), () => Promise.resolve(mount), { wait: true });
  await flush();
  expect(events).toEqual(["mount:first"]);
});
