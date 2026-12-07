import type { ReactElement } from "react";
import { Expandable } from "../../src/atoms/expandable.tsx";
import { Badge } from "../../src/atoms/badge.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Atoms/Expandable",
  component: Expandable,
  parameters: {
    docs: {
      description: {
        component:
          "Animated expand/collapse panel with CSS grid height animation. Smooth open/close with staggered content fade and chevron rotation.",
      },
    },
  },
};

export const Default = group(0, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <Expandable
        id="expandable-single-default"
        trigger={
          <>
            <span className="text-sm font-medium">What is an AI readiness score?</span>
          </>
        }
      >
        <p className="text-sm opacity-70 pt-3">
          An AI readiness score measures how well your website is prepared for AI agents to
          discover, understand, and interact with your content. It evaluates multiple checkpoints
          across 5 categories.
        </p>
      </Expandable>
    </Template>
  </>
));

export const Open = group(1, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <Expandable
        id="expandable-single-open"
        open
        trigger={
          <>
            <span className="text-sm font-medium">What is llms.txt?</span>
          </>
        }
      >
        <p className="text-sm opacity-70 pt-3">
          {"A plain-text file at "}
          <code className="text-technical bg-base-content/[0.06] px-1.5 py-0.5 rounded">
            /llms.txt
          </code>
          {
            " that describes your website for AI language models. It helps agents understand your site's purpose, content structure, and available APIs."
          }
        </p>
      </Expandable>
    </Template>
  </>
));

export const StyledTrigger = group(2, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <Expandable
        id="expandable-single-styled-trigger"
        className="rounded-[1.25rem] bg-base-200 p-5"
        trigger={
          <>
            <div className="flex items-center gap-3">
              <span className="ph-magnifying-glass-bold size-5 opacity-70" />
              <span className="text-card-title">AI CONTENT DISCOVERY</span>
              <Badge variant="green">78</Badge>
            </div>
          </>
        }
      >
        <div className="pt-4 space-y-2">
          <div className="flex items-center gap-2 text-sm">
            <span className="ph-check-bold size-3.5 text-success" />
            <span>robots.txt present</span>
            <span className="ml-auto font-mono text-success">3/3</span>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <span className="ph-minus-bold size-3.5 text-warning" />
            <span>AI crawler directives</span>
            <span className="ml-auto font-mono text-warning">1/3</span>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <span className="ph-check-bold size-3.5 text-success" />
            <span>XML sitemap</span>
            <span className="ml-auto font-mono text-success">3/3</span>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <span className="ph-x-bold size-3.5 text-error" />
            <span>llms.txt</span>
            <span className="ml-auto font-mono text-error">0/3</span>
          </div>
        </div>
      </Expandable>
    </Template>
  </>
));

export const DarkCard = group(3, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <Expandable
        id="expandable-single-dark-card"
        className="rounded-[1.25rem] bg-[#1A1D23] text-[#F0F0F0] p-5"
        trigger={
          <>
            <div className="flex items-center gap-3">
              <span className="ph-shield-check-bold size-5 opacity-70" />
              <span className="text-card-title">SECURITY &amp; TRUST</span>
              <Badge variant="red">32</Badge>
            </div>
          </>
        }
      >
        <div className="pt-4 text-sm opacity-70 leading-relaxed">
          <p>
            Missing HTTPS enforcement, HSTS headers, and Content Security Policy. These are critical
            for AI agent trust verification.
          </p>
          <div className="mt-3 bg-white/[0.04] rounded-xl p-4">
            <div className="flex items-start gap-3">
              <span className="ph-lightbulb-fill size-5 text-[#E8614D] shrink-0 mt-0.5" />
              <div>
                <h5 className="text-sm font-bold font-display uppercase tracking-wide text-[#F0F0F0]">
                  Enable HSTS
                </h5>
                <p className="text-sm opacity-60 mt-1">
                  Add Strict-Transport-Security header to enforce HTTPS connections.
                </p>
              </div>
            </div>
          </div>
        </div>
      </Expandable>
    </Template>
  </>
));

export const Minimal = group(4, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <Expandable
        id="expandable-single-minimal"
        trigger={
          <>
            <span className="text-sm font-medium">Show technical details</span>
          </>
        }
      >
        <pre className="text-technical bg-[#1A1D23] text-[#F0F0F0] rounded-lg p-3 mt-3 overflow-x-auto">
          {"User-agent: GPTBot\nAllow: /\n\nUser-agent: ClaudeBot\nAllow: /"}
        </pre>
      </Expandable>
    </Template>
  </>
));

export const WithBorder = group(5, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <Expandable
        id="expandable-single-with-border"
        className="border-b border-base-content/10 pb-4"
        trigger={
          <>
            <span className="text-sm font-medium">How often should I re-scan my website?</span>
          </>
        }
      >
        <p className="text-sm opacity-70 pt-3">
          We recommend scanning after every major deployment or content update. For most sites, a
          weekly scan is sufficient to track AI readiness improvements.
        </p>
      </Expandable>
    </Template>
  </>
));
