/** Number formats of the chart axes and labels. */

export const formatCompact = (value: number): string => {
  const scales: ReadonlyArray<readonly [number, string]> = [
    [1_000_000_000, "B"],
    [1_000_000, "M"],
    [1_000, "K"],
  ];
  const scale = scales.find(([size]) => Math.abs(value) >= size);
  if (scale !== undefined) {
    return `${(value / scale[0]).toFixed(1)}${scale[1]}`;
  }
  return value % 1 === 0 ? value.toString() : value.toFixed(1);
};

const formatCurrencyCompact = (value: number): string => {
  const prefix = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  })
    .format(0)
    .replace("0", "");
  return prefix + formatCompact(value);
};

export const formatPercent = (value: number, decimals = 0): string => `${value.toFixed(decimals)}%`;

/** The tick format of an axis. */
export const createTickFormatter = (format: string | undefined): ((value: number) => string) => {
  if (format === "percent") {
    return (value) => formatPercent(value);
  }
  return format === "currency" ? formatCurrencyCompact : formatCompact;
};
