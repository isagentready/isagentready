import type { ReactElement } from "react";
import { Button } from "../../src/core/button.tsx";
import { group } from "../support.tsx";

export default {
  title: "Actions/Button",
  component: Button,
  parameters: {
    docs: {
      description: {
        component:
          "The one product button, built on the DaisyUI btn and the theme tokens, with 8 variants, 4 sizes, Phosphor icon support, pill or field radius, and a loading state.",
      },
    },
  },
};

export const Variants = group(0, (): ReactElement => (
  <>
    <Button id="button-variants-default">Default</Button>
    <Button id="button-variants-primary" variant="primary">
      Primary
    </Button>
    <Button id="button-variants-secondary" variant="secondary">
      Secondary
    </Button>
    <Button id="button-variants-ghost" variant="ghost">
      Ghost
    </Button>
    <Button id="button-variants-outline" variant="outline">
      Outline
    </Button>
    <Button id="button-variants-danger" variant="danger">
      Remove
    </Button>
    <Button id="button-variants-link" variant="link">
      View result
    </Button>
    <Button id="button-variants-cta" variant="cta">
      SCAN YOUR WEBSITE
    </Button>
  </>
));

export const Sizes = group(1, (): ReactElement => (
  <>
    <Button id="button-sizes-xs" size="xs" variant="primary">
      Extra Small
    </Button>
    <Button id="button-sizes-sm" size="sm" variant="primary">
      Small
    </Button>
    <Button id="button-sizes-md" size="md" variant="primary">
      Medium
    </Button>
    <Button id="button-sizes-lg" size="lg" variant="primary">
      Large
    </Button>
  </>
));

export const LeadingIcons = group(2, (): ReactElement => (
  <>
    <Button id="button-leading-icons-scan" icon="ph-magnifying-glass" variant="primary">
      Scan Website
    </Button>
    <Button id="button-leading-icons-download" icon="ph-file-pdf" variant="secondary">
      Download Report
    </Button>
    <Button id="button-leading-icons-rankings" icon="ph-trophy" variant="secondary">
      View Rankings
    </Button>
    <Button id="button-leading-icons-add" icon="ph-plus" variant="primary">
      Add Website
    </Button>
    <Button id="button-leading-icons-share" icon="ph-share-network" variant="ghost">
      Share Results
    </Button>
    <Button id="button-leading-icons-lightning" icon="ph-lightning-fill" variant="primary">
      Quick Scan
    </Button>
  </>
));

export const TrailingIcons = group(3, (): ReactElement => (
  <>
    <Button
      id="button-trailing-icons-get-started"
      size="lg"
      trailingIcon="ph-arrow-right"
      variant="secondary"
    >
      Get Started
    </Button>
    <Button id="button-trailing-icons-next" trailingIcon="ph-arrow-right" variant="primary">
      Next
    </Button>
    <Button id="button-trailing-icons-external" trailingIcon="ph-arrow-up-right" variant="ghost">
      View Details
    </Button>
    <Button
      id="button-trailing-icons-dropdown-caret"
      shape="pill"
      trailingIcon="ph-caret-down"
      variant="outline"
    >
      this week
    </Button>
  </>
));

export const BothIcons = group(4, (): ReactElement => (
  <>
    <Button
      id="button-both-icons-navigate"
      icon="ph-compass"
      size="lg"
      trailingIcon="ph-arrow-right"
      variant="secondary"
    >
      Explore
    </Button>
    <Button
      id="button-both-icons-filter-action"
      icon="ph-funnel"
      shape="pill"
      trailingIcon="ph-caret-down"
      variant="outline"
    >
      All Categories
    </Button>
  </>
));

export const PillShapes = group(5, (): ReactElement => (
  <>
    <Button id="button-pill-shapes-pill-primary" shape="pill" variant="primary">
      Pill Primary
    </Button>
    <Button id="button-pill-shapes-pill-ghost" shape="pill" variant="ghost">
      Pill Ghost
    </Button>
    <Button id="button-pill-shapes-pill-dark" shape="pill" variant="secondary">
      LOG IN
    </Button>
    <Button id="button-pill-shapes-pill-secondary" shape="pill" variant="secondary">
      SIGN UP
    </Button>
    <Button id="button-pill-shapes-pill-tag-sm" shape="pill" size="xs" variant="outline">
      WebMCP
    </Button>
    <Button
      id="button-pill-shapes-pill-filter"
      shape="pill"
      size="sm"
      trailingIcon="ph-caret-down"
      variant="outline"
    >
      All Categories
    </Button>
  </>
));

export const States = group(6, (): ReactElement => (
  <>
    <Button id="button-states-enabled" variant="primary">
      Enabled
    </Button>
    <Button id="button-states-disabled" disabled variant="primary">
      Disabled
    </Button>
    <Button id="button-states-loading" loading variant="primary">
      Scanning...
    </Button>
    <Button id="button-states-loading-secondary" loading variant="secondary">
      Generating PDF...
    </Button>
  </>
));

export const FullWidth = group(7, (): ReactElement => (
  <>
    <Button id="button-single-full-width" fullWidth icon="ph-rocket-launch" variant="primary">
      Start Full Scan
    </Button>
  </>
));

export const DesignShowcase = group(8, (): ReactElement => (
  <>
    <Button id="button-design-showcase-nav-login" shape="pill" size="sm" variant="ghost">
      LOG IN
    </Button>
    <Button id="button-design-showcase-nav-signup" shape="pill" size="sm" variant="secondary">
      SIGN UP
    </Button>
    <Button
      id="button-design-showcase-hero-cta"
      size="lg"
      trailingIcon="ph-arrow-right"
      variant="secondary"
    >
      GET STARTED
    </Button>
    <Button
      id="button-design-showcase-hero-scan"
      icon="ph-magnifying-glass-bold"
      size="lg"
      variant="primary"
    >
      SCAN NOW
    </Button>
    <Button
      id="button-design-showcase-report-action"
      icon="ph-file-pdf"
      shape="pill"
      size="sm"
      variant="secondary"
    >
      Download PDF
    </Button>
    <Button
      id="button-design-showcase-rescan-action"
      icon="ph-arrows-clockwise"
      shape="pill"
      size="sm"
      variant="secondary"
    >
      Re-scan Website
    </Button>
  </>
));

export const AsLink = group(9, (): ReactElement => (
  <>
    <Button id="button-single-as-link" href="/" trailingIcon="ph-arrow-right" variant="primary">
      Go Home
    </Button>
  </>
));
