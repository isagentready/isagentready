/**
 * The components that a blog post can use. The names are the Phoenix function components in
 * PascalCase, so `scripts/convert-blog.exs` maps `<.prose_text>` to `<ProseText>`.
 */
import { CodeBlock } from "@isagentready/ui/atoms/code-block";
import { Eyebrow } from "@isagentready/ui/atoms/eyebrow";
import { InlineCode } from "@isagentready/ui/atoms/prose";
import { TextLink, type TextLinkProps } from "@isagentready/ui/atoms/text-link";
import { Card } from "@isagentready/ui/cards/card";
import { currentColourBands } from "@isagentready/scanner/current-version";
import {
  BarChart,
  DonutChart,
  LineChart,
  RadarChart,
  type RadarChartProps,
  type RadarPoint,
  SegmentedBar,
  withBands,
} from "@isagentready/ui/charts";
import { scoreBandsOf } from "@isagentready/ui/helpers";
import { Link } from "@isagentready/ui/link";
import type { ComponentType, ReactElement, ReactNode } from "react";
import {
  ArticleAlertCard,
  ArticleCallout,
  ArticleHeading,
  ArticleList,
  ArticleStat,
  ArticleText,
} from "./article-parts.tsx";

const trimEdgeText = (children: ReactNode): ReactNode => {
  if (typeof children === "string") {
    return children.trim();
  }
  if (!Array.isArray(children) || children.length === 0) {
    return children;
  }
  return children.map((child: ReactNode, index: number) => {
    if (typeof child !== "string") {
      return child;
    }
    const startTrimmed = index === 0 ? child.trimStart() : child;
    return index === children.length - 1 ? startTrimmed.trimEnd() : startTrimmed;
  });
};

const proseInlineLinkClass =
  "inline font-semibold text-primary underline decoration-1 [text-underline-position:from-font] hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring rounded-xs";

/**
 * Inline prose link for blog MDX. Uses `display: inline` instead of `inline-flex`
 * so multi-word links wrap with surrounding text and keep trailing punctuation attached.
 */
const ProseTextLink = ({
  icon,
  trailingIcon,
  variant: _variant,
  size: _size,
  className,
  children,
  ...rest
}: TextLinkProps): ReactElement => {
  if (icon !== undefined || trailingIcon !== undefined) {
    return (
      <TextLink
        icon={icon}
        trailingIcon={trailingIcon}
        variant={_variant}
        size={_size}
        className={className}
        {...rest}
      >
        {children}
      </TextLink>
    );
  }
  return (
    <Link
      className={
        className === undefined ? proseInlineLinkClass : `${proseInlineLinkClass} ${className}`
      }
      {...rest}
    >
      {trimEdgeText(children)}
    </Link>
  );
};

const currentScoreBands = scoreBandsOf(currentColourBands);

/** A radar chart in a post. Its scores have the colors of the current methodology version. */
const ArticleRadarChart = ({
  data,
  ...rest
}: Omit<RadarChartProps, "data"> & { readonly data: ReadonlyArray<RadarPoint> }): ReactElement => (
  <RadarChart {...rest} data={withBands(data, currentScoreBands)} />
);

/** The components of a post, plus `CheckpointCount`, which shows the count of the methodology. */
export const blogComponents = (
  checkpointCount: number,
): Readonly<Record<string, ComponentType<never>>> => ({
  AlertCard: ArticleAlertCard,
  BarChart,
  Callout: ArticleCallout,
  Card,
  CheckpointCount: (): ReactElement => <>{checkpointCount}</>,
  CodeBlock,
  DonutChart,
  Eyebrow,
  InlineCode,
  LineChart,
  ProseHeading: ArticleHeading,
  ProseList: ArticleList,
  ProseText: ArticleText,
  RadarChart: ArticleRadarChart,
  SegmentedBar,
  StatCard: ArticleStat,
  TextLink: ProseTextLink,
});
