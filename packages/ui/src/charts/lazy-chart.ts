/**
 * Loads a chart renderer only when a chart mounts, so the D3 code stays out of the first bundle.
 * With `wait`, a chart inside a closed `<details>` loads when the details opens.
 */

/** Starts a renderer on an element and returns the function that stops it. */
export type Mount = (element: HTMLElement) => () => void;

export type LazyChartOptions = {
  readonly wait?: boolean;
  readonly name?: string;
  readonly onError?: (message: string) => void;
};

const reportError = (message: string): void => {
  console.error(message);
};

/** Loads the renderer and mounts it. Returns the function that stops the load or the renderer. */
export const startLazyChart = (
  element: HTMLElement,
  load: () => Promise<Mount>,
  options: LazyChartOptions = {},
): (() => void) => {
  let stopped = false;
  let unmount: (() => void) | null = null;
  const start = (): void => {
    load().then(
      (mount) => {
        if (!stopped) {
          unmount = mount(element);
        }
      },
      () => {
        if (!stopped) {
          (options.onError ?? reportError)(`Unable to load ${options.name ?? "chart"} renderer`);
        }
      },
    );
  };
  const details = options.wait === true ? element.closest("details") : null;
  const onToggle = (): void => {
    if (details?.open === true) {
      details.removeEventListener("toggle", onToggle);
      start();
    }
  };
  if (details === null || details.open) {
    start();
  } else {
    details.addEventListener("toggle", onToggle);
  }
  return () => {
    stopped = true;
    details?.removeEventListener("toggle", onToggle);
    unmount?.();
    unmount = null;
  };
};
