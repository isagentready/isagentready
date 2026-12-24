import type { ReactElement } from "react";
import { CategorySection } from "../../src/features/category-section.tsx";
import { CheckpointRow } from "../../src/features/checkpoint-row.tsx";
import { legacyScoreBands } from "../../src/lib/helpers.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Features/Category Section",
  component: CategorySection,
  parameters: {
    docs: {
      description: {
        component:
          "Expandable category section with score bar, score color, and nested checkpoint rows. Each category has a colored left border and dot indicator.",
      },
    },
  },
};

export const Closed = group(0, (): ReactElement => (
  <>
    <Template className="max-w-2xl space-y-3">
      <CategorySection
        id="category-section-single-closed"
        category="discovery"
        label="AI Content Discovery"
        score={78}
        bands={legacyScoreBands}
        weight={30}
      >
        <CheckpointRow label="robots.txt present" status="pass" points="3/3" />
        <CheckpointRow label="AI crawler directives" status="partial" points="1/3" />
        <CheckpointRow label="XML sitemap" status="pass" points="3/3" />
      </CategorySection>
    </Template>
  </>
));

export const Open = group(1, (): ReactElement => (
  <>
    <Template className="max-w-2xl space-y-3">
      <CategorySection
        id="category-section-single-open"
        category="discovery"
        label="AI Content Discovery"
        open
        score={78}
        bands={legacyScoreBands}
        weight={30}
      >
        <CheckpointRow label="robots.txt present" status="pass" points="3/3" />
        <CheckpointRow
          label="AI crawler directives"
          status="partial"
          points="1/3"
          detail="Only GPTBot blocked, missing other crawlers"
        />
        <CheckpointRow label="XML sitemap" status="pass" points="3/3" />
        <CheckpointRow label="llms.txt" status="fail" points="0/3" detail="No llms.txt found" />
        <CheckpointRow label="Meta robots" status="pass" points="3/3" />
        <CheckpointRow label="Canonical URL" status="pass" points="3/3" />
      </CategorySection>
    </Template>
  </>
));

export const HighScore = group(2, (): ReactElement => (
  <>
    <Template className="max-w-2xl space-y-3">
      <CategorySection
        id="category-section-single-high-score"
        category="security"
        label="Security & Trust"
        open
        score={91}
        bands={legacyScoreBands}
        weight={15}
      >
        <CheckpointRow label="HTTPS enabled" status="pass" points="3/3" />
        <CheckpointRow label="HSTS header" status="pass" points="3/3" />
        <CheckpointRow label="Content Security Policy" status="pass" points="3/3" />
        <CheckpointRow label="Security headers" status="pass" points="3/3" />
        <CheckpointRow label="CORS configuration" status="partial" points="1/3" />
        <CheckpointRow label="Rate limiting" status="pass" points="3/3" />
      </CategorySection>
    </Template>
  </>
));

export const LowScore = group(3, (): ReactElement => (
  <>
    <Template className="max-w-2xl space-y-3">
      <CategorySection
        id="category-section-single-low-score"
        category="protocols"
        label="Agent Protocols"
        open
        score={22}
        bands={legacyScoreBands}
        weight={15}
      >
        <CheckpointRow label="WebMCP declarative" status="fail" points="0/5" />
        <CheckpointRow label="WebMCP manifest" status="fail" points="0/3" />
        <CheckpointRow label="A2A Agent Card" status="fail" points="0/3" />
        <CheckpointRow label="MCP discovery" status="fail" points="0/3" />
        <CheckpointRow
          label="OpenAPI spec"
          status="partial"
          points="2/3"
          detail="Found but incomplete"
        />
        <CheckpointRow label="agents.json" status="fail" points="0/3" />
      </CategorySection>
    </Template>
  </>
));

export const StructuredData = group(4, (): ReactElement => (
  <>
    <Template className="max-w-2xl space-y-3">
      <CategorySection
        id="category-section-single-structured-data"
        category="search"
        label="Structured Data"
        score={65}
        bands={legacyScoreBands}
        weight={25}
      >
        <CheckpointRow
          label="JSON-LD markup"
          status="partial"
          points="2/5"
          detail="Found JSON-LD but missing Organization type"
        />
        <CheckpointRow label="Schema.org types" status="pass" points="3/3" />
        <CheckpointRow label="Entity linking" status="fail" points="0/3" />
        <CheckpointRow label="Schema validation" status="partial" points="1/3" />
      </CategorySection>
    </Template>
  </>
));
