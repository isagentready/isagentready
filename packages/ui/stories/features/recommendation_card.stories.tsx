import type { ReactElement } from "react";
import { RecommendationCard } from "../../src/features/recommendation-card.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Features/Recommendation Card",
  component: RecommendationCard,
  parameters: {
    docs: {
      description: {
        component:
          "Compact recommendation card with priority accent, title, description, and optional code snippet. Designed for use inside checkpoint_row expandable content.",
      },
    },
  },
};

export const Priorities = group(0, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <RecommendationCard
        id="recommendation-card-priorities-high"
        description="Specify which AI crawlers can access your content. This is critical for controlling how AI agents interact with your site."
        priority="high"
        title="Add robots.txt AI directives"
      />
    </Template>
    <Template className="max-w-2xl">
      <RecommendationCard
        id="recommendation-card-priorities-medium"
        description="Include a reference to your XML sitemap in robots.txt so AI crawlers can discover all your pages efficiently."
        priority="medium"
        title="Add XML sitemap reference"
      />
    </Template>
    <Template className="max-w-2xl">
      <RecommendationCard
        id="recommendation-card-priorities-low"
        description="An llms.txt file helps LLMs understand your site structure and content."
        priority="low"
        title="Consider adding llms.txt"
      />
    </Template>
  </>
));

export const WithCodeSnippet = group(1, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <RecommendationCard
        id="recommendation-card-single-with-code-snippet"
        description="Specify which AI crawlers can access your content."
        priority="high"
        title="Add robots.txt AI directives"
      >
        <pre className="bg-[#1A1D23] rounded-lg p-3 text-sm font-mono text-[#F0F0F0] overflow-x-auto">
          {
            "User-agent: GPTBot\nAllow: /\n\nUser-agent: ClaudeBot\nAllow: /\n\nUser-agent: PerplexityBot\nAllow: /"
          }
        </pre>
      </RecommendationCard>
    </Template>
  </>
));

export const WithHtmlSnippet = group(2, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <RecommendationCard
        id="recommendation-card-single-with-html-snippet"
        description="Include a meta robots tag to control AI crawler indexing behavior."
        icon="ph-code-fill"
        priority="medium"
        title="Add meta robots tag"
      >
        <pre className="bg-[#1A1D23] rounded-lg p-3 text-sm font-mono text-[#F0F0F0] overflow-x-auto">
          {
            '<meta name="robots" content="index, follow">\n<meta name="googlebot" content="index, follow">\n<meta name="GPTBot" content="index, follow">'
          }
        </pre>
      </RecommendationCard>
    </Template>
  </>
));

export const TextOnly = group(3, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <RecommendationCard
        id="recommendation-card-single-text-only"
        description="Your site is currently served over HTTP. HTTPS is essential for secure AI agent interactions and is a baseline requirement for modern web standards."
        icon="ph-shield-check-fill"
        priority="high"
        title="Enable HTTPS"
      />
    </Template>
  </>
));

export const CustomIcon = group(4, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <RecommendationCard
        id="recommendation-card-single-custom-icon"
        description="Create an /llms.txt file with a markdown heading and relevant URLs to help LLMs understand your site."
        icon="ph-file-text-bold"
        priority="medium"
        title="Add llms.txt file"
      />
    </Template>
  </>
));

/**
 * Not a Phoenix group: sources from a scanned site. Only the http and https sources are links.
 */
export const UnsafeSources = {
  name: "Unsafe sources",
  render: (): ReactElement => (
    <Template className="max-w-2xl">
      <RecommendationCard
        description="A reference can come from the scanned site."
        priority="high"
        title="Sources from a scanned site"
        references={[
          { title: "Specification", url: "https://example.org/spec" },
          { title: "Script link", url: "javascript:alert(1)" },
          { title: "Data link", url: "data:text/html,hello" },
        ]}
      />
    </Template>
  ),
};
