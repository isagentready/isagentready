/**
 * The shared lifecycle of the chart renderers. A renderer draws into its container with D3.
 * It draws again when the width changes and when the theme of the page or of a card changes.
 */

export type ChartRender<Config> = (element: HTMLElement, config: Config, animate: boolean) => void;

/**
 * Draws the chart and keeps it in step with the container width and the theme. Returns the
 * function that stops it. The component passes the same config that it renders in `data-config`.
 */
export const hostChart = <Config>(
  element: HTMLElement,
  config: Config,
  render: ChartRender<Config>,
  onDestroy?: () => void,
): (() => void) => {
  render(element, config, true);
  let lastWidth = element.clientWidth;
  const resizeObserver = new ResizeObserver(() => {
    if (element.clientWidth !== lastWidth) {
      lastWidth = element.clientWidth;
      render(element, config, false);
    }
  });
  resizeObserver.observe(element);
  // Only a theme change on the chart or on an ancestor draws again. A change on another card
  // must not replace this chart, because that removes the keyboard focus from it.
  const themeObserver = new MutationObserver((records) => {
    if (records.some((record) => record.target.contains(element))) {
      render(element, config, false);
    }
  });
  // The subtree option also catches a card that changes its own `data-theme`.
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
    subtree: true,
  });
  return () => {
    resizeObserver.disconnect();
    themeObserver.disconnect();
    onDestroy?.();
  };
};
