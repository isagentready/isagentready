// @vitest-environment happy-dom
/**
 * Guards the gap between the grid of a bar chart and each bar at each frame of the entrance
 * animation. A grid dash next to a bar edge lowers the edge contrast below 3:1 (WCAG 1.4.11).
 */
import { afterAll, describe, expect, it, vi } from "vite-plus/test";
import { renderBarChart } from "../src/charts/draw/bar-chart.ts";
import { bars, chartWith, touches, unexplainedHoles } from "./bar-grid-geometry.ts";

// d3 reads the clock and the frame function when it loads. So the clock is fake before each import.
vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "performance", "setTimeout", "Date"] });
});

afterAll(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("bar chart grid animation", () => {
  it("keeps each grid dash away from each bar edge at each frame of the animation", () => {
    // The elastic ease grows a bar to about 110% of its height before it settles. A bar with
    // value 7.5 then grows past the grid line at 8.
    const chart = chartWith([7.5, 3.6, 9.2, 5.5], true, renderBarChart);
    // The first bar starts at its baseline.
    expect(bars(chart)[0]?.top).toBe(bars(chart)[0]?.bottom);
    const failures: Array<string> = [];
    for (let elapsed = 0; elapsed <= 1400; elapsed += 16) {
      vi.advanceTimersByTime(16);
      failures.push(...touches(chart).map((touch) => `${elapsed} ms: ${touch}`));
      failures.push(...unexplainedHoles(chart).map((hole) => `${elapsed} ms: ${hole}`));
    }
    expect(failures).toEqual([]);
    // The bars reach their final height.
    const final = bars(chart);
    const still = chartWith([7.5, 3.6, 9.2, 5.5], false, renderBarChart);
    expect(final).toEqual(bars(still));
  });

  it("lets a bar grow to its full height when the pointer enters it during the animation", () => {
    const values = [7.5, 3.6, 9.2, 5.5];
    const chart = chartWith(values, true, renderBarChart);
    vi.advanceTimersByTime(64);
    chart.querySelector(".bar")?.dispatchEvent(new MouseEvent("mouseenter"));
    vi.advanceTimersByTime(1400);
    expect(bars(chart)).toEqual(bars(chartWith(values, false, renderBarChart)));
    expect(touches(chart)).toEqual([]);
  });
});
