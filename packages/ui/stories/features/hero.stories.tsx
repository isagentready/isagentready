import type { ReactElement } from "react";
import { Hero } from "../../src/features/hero.tsx";
import { FormInput } from "../../src/forms/form-input.tsx";
import { Button } from "../../src/core/button.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Features/Hero",
  component: Hero,
  parameters: {
    docs: {
      description: {
        component:
          "Composable hero section with display heading, subtitle, and CTA content. Transparent background for flexible page composition.",
      },
    },
  },
};

export const Default = group(0, (): ReactElement => (
  <>
    <Hero
      id="hero-single-default"
      title={<>IS YOUR WEBSITE READY FOR AI AGENTS?</>}
      subtitle={
        <>
          Scan your website across 5 categories. Get actionable recommendations to improve AI agent
          readiness.
        </>
      }
    >
      <div className="flex gap-3 max-w-xl mx-auto">
        <FormInput
          shape="pill"
          size="lg"
          icon="ph-globe"
          placeholder="Enter domain..."
          name="url"
          className="flex-1"
        />
        <Button variant="cta">SCAN NOW</Button>
      </div>
    </Hero>
  </>
));

export const Minimal = group(1, (): ReactElement => (
  <>
    <Hero id="hero-single-minimal" title={<>SCAN YOUR WEBSITE</>}>
      <div className="max-w-md mx-auto">
        <FormInput
          shape="pill"
          size="lg"
          icon="ph-globe"
          placeholder="Enter domain..."
          name="url"
        />
      </div>
    </Hero>
  </>
));

export const WithStats = group(2, (): ReactElement => (
  <>
    <Hero
      id="hero-single-with-stats"
      title={<>AI AGENT READINESS SCANNER</>}
      subtitle={<>Check if your website is ready for the AI-powered web.</>}
    >
      <div className="space-y-6">
        <div className="flex gap-3 max-w-xl mx-auto">
          <FormInput
            shape="pill"
            size="lg"
            icon="ph-globe"
            placeholder="Enter domain..."
            name="url"
            className="flex-1"
          />
          <Button variant="cta">SCAN NOW</Button>
        </div>
        <div className="flex items-center justify-center gap-6 text-sm opacity-60">
          <span className="flex items-center gap-1.5">
            <span className="ph-check-circle-fill size-4 text-success" />
            1,247 websites scanned
          </span>
          <span className="flex items-center gap-1.5">
            <span className="ph-timer-fill size-4" />5 categories
          </span>
          <span className="flex items-center gap-1.5">
            <span className="ph-shield-check-fill size-4" />5 categories
          </span>
        </div>
      </div>
    </Hero>
  </>
));

export const DarkBackground = group(3, (): ReactElement => (
  <>
    <Template className="rounded-[1.25rem] bg-[#1A1D23] p-12">
      <Hero
        id="hero-single-dark-background"
        title={<>IS YOUR WEBSITE READY FOR AI AGENTS?</>}
        subtitle={
          <>
            Scan your website across 5 categories. Get actionable recommendations to improve AI
            agent readiness.
          </>
        }
      >
        <div className="flex gap-3 max-w-xl mx-auto">
          <FormInput
            shape="pill"
            size="lg"
            icon="ph-globe"
            placeholder="Enter domain..."
            name="url"
            className="flex-1"
          />
          <Button variant="cta">SCAN NOW</Button>
        </div>
      </Hero>
    </Template>
  </>
));
