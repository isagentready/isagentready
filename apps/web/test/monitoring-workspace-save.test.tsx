// @vitest-environment happy-dom
/** The form "Save to workspace" posts one time, also after a double click. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { SaveToWorkspace } from "../src/pages/monitoring/site.tsx";

it("posts the save to the workspace one time after a double click", async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const posted = vi.fn<(event: Event) => void>((event) => event.preventDefault());
  container.addEventListener("submit", posted);
  await act(async () => root.render(<SaveToWorkspace locale="en" />));
  const button = container.querySelector("button");
  expect(button?.disabled).toBe(false);
  await act(async () => button?.click());
  await act(async () => button?.click());
  expect(posted).toHaveBeenCalledTimes(1);
});
