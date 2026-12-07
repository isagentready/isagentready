import { m } from "@isagentready/i18n";
import type { ComponentPropsWithoutRef, ReactElement } from "react";
import { cx } from "../lib/cx.ts";

type SkeletonType = "line" | "circle" | "card" | "score" | "chart" | "image";

export type SkeletonProps = Omit<ComponentPropsWithoutRef<"div">, "className" | "children"> & {
  readonly type?: SkeletonType | undefined;
  /** A Tailwind width class, for example `w-32`. */
  readonly width?: string | undefined;
  /** A Tailwind height class, for example `h-4`. */
  readonly height?: string | undefined;
  /** The number of lines of the `line` type. */
  readonly lines?: number | undefined;
  readonly className?: string | undefined;
};

/** The shape classes of each type with its default width and height. */
const shapes: Readonly<
  Record<
    Exclude<SkeletonType, "line">,
    readonly [shape: string, width: string, height: string | null]
  >
> = {
  circle: ["rounded-full skeleton-shimmer aspect-square", "size-10", null],
  card: ["rounded-[1.25rem] skeleton-shimmer", "w-full", "h-32"],
  score: ["rounded-full skeleton-shimmer", "w-16", "h-10"],
  chart: ["rounded-[1.25rem] skeleton-shimmer", "w-full", "h-48"],
  image: ["rounded-full skeleton-shimmer aspect-square", "size-10", null],
};

const lineWidth = (line: number, total: number): string => {
  if (line === 1) {
    return "w-full";
  }
  return line === total ? "w-3/5" : "w-4/5";
};

/** A placeholder with a shimmer for a loading state. */
export const Skeleton = ({
  type = "line",
  width,
  height,
  lines = 1,
  className,
  ...rest
}: SkeletonProps): ReactElement => {
  const status = {
    role: "status",
    "aria-busy": true,
    "aria-label": m.default_loading_5ad37485(),
  } as const;
  if (type === "line") {
    return (
      <div className={cx("space-y-2.5", className)} {...status} {...rest}>
        {Array.from({ length: lines }, (_, index) => (
          <div
            key={index}
            className={cx(
              "rounded-full skeleton-shimmer",
              height ?? "h-4",
              width ?? lineWidth(index + 1, lines),
            )}
          />
        ))}
      </div>
    );
  }
  const [shape, defaultWidth, defaultHeight] = shapes[type];
  return (
    <div
      className={cx(
        shape,
        width ?? defaultWidth,
        defaultHeight === null ? null : (height ?? defaultHeight),
        className,
      )}
      {...status}
      {...rest}
    />
  );
};
