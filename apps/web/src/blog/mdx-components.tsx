/**
 * The components that a blog post can use. The names are the Phoenix function components in
 * PascalCase, so `scripts/convert-blog.exs` maps `<.prose_text>` to `<ProseText>`.
 */
import { Callout } from "@isagentready/ui/atoms/callout";
import { CodeBlock } from "@isagentready/ui/atoms/code-block";
import { Eyebrow } from "@isagentready/ui/atoms/eyebrow";
import { InlineCode, ProseHeading, ProseList, ProseText } from "@isagentready/ui/atoms/prose";
import { TextLink, type TextLinkProps } from "@isagentready/ui/atoms/text-link";
import { AlertCard } from "@isagentready/ui/cards/alert-card";
import { Card } from "@isagentready/ui/cards/card";
import { StatCard } from "@isagentready/ui/cards/stat-card";
import { BarChart, DonutChart, LineChart, RadarChart, SegmentedBar } from "@isagentready/ui/charts";
import { Link } from "@isagentready/ui/link";
import type { ComponentType, ReactElement, ReactNode } from "react";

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
  "inline font-medium text-primary underline underline-offset-2 decoration-1 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring rounded-xs";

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

/** The components of a post, plus `CheckpointCount`, which shows the count of the methodology. */
export const blogComponents = (
  checkpointCount: number,
): Readonly<Record<string, ComponentType<never>>> => ({
  AlertCard,
  BarChart,
  Callout,
  Card,
  CheckpointCount: (): ReactElement => <>{checkpointCount}</>,
  CodeBlock,
  DonutChart,
  Eyebrow,
  InlineCode,
  LineChart,
  ProseHeading,
  ProseList,
  ProseText,
  RadarChart,
  SegmentedBar,
  StatCard,
  TextLink: ProseTextLink,
});
