import type { ReactElement } from "react";
import { NavCard } from "../../src/cards/nav-card.tsx";
import { group } from "../support.tsx";

export default {
  title: "Cards/Nav Card",
  component: NavCard,
  parameters: {
    docs: {
      description: {
        component:
          "Navigation card with small label, large display heading, and arrow link. For landing page CTAs and category selection.",
      },
    },
  },
};

export const ColorVariants = group(0, (): ReactElement => (
  <>
    <NavCard
      id="nav-card-color-variants-coral-nav"
      heading="SCAN"
      label="CHECK YOUR WEBSITE"
      href="/scan"
      variant="coral"
    />
    <NavCard
      id="nav-card-color-variants-gold-nav"
      heading="FAQ"
      label="HAVE QUESTIONS?"
      href="/faq"
      variant="gold"
    />
    <NavCard
      id="nav-card-color-variants-dark-nav"
      heading="GET STARTED"
      label="AI READINESS SCANNER"
      href="/scan"
      variant="muted"
    />
    <NavCard
      id="nav-card-color-variants-teal-nav"
      heading="RANKINGS"
      label="TOP PERFORMERS"
      href="/rankings"
      variant="teal"
    />
    <NavCard
      id="nav-card-color-variants-violet-nav"
      heading="ANALYTICS"
      label="DATA INSIGHTS"
      href="/analytics"
      variant="violet"
    />
    <NavCard
      id="nav-card-color-variants-cyan-nav"
      heading="DOCS"
      label="LEARN MORE"
      href="/docs"
      variant="cyan"
    />
  </>
));

export const HeadingSizes = group(1, (): ReactElement => (
  <>
    <NavCard
      id="nav-card-heading-sizes-size-md"
      heading="SCAN"
      headingSize="md"
      label="MEDIUM SIZE"
      href="/scan"
      variant="coral"
    />
    <NavCard
      id="nav-card-heading-sizes-size-lg"
      heading="SCAN"
      headingSize="lg"
      label="LARGE SIZE (DEFAULT)"
      href="/scan"
      variant="coral"
    />
    <NavCard
      id="nav-card-heading-sizes-size-xl"
      heading="SCAN"
      headingSize="xl"
      label="EXTRA LARGE"
      href="/scan"
      variant="coral"
    />
  </>
));

export const WithContent = group(2, (): ReactElement => (
  <>
    <NavCard
      id="nav-card-single-with-content"
      heading="GET STARTED"
      label="AI READINESS SCANNER"
      href="/scan"
      variant="muted"
    >
      5 categories — discover how ready your website is for AI agents.
    </NavCard>
  </>
));

export const WithoutLabel = group(3, (): ReactElement => (
  <>
    <NavCard id="nav-card-single-without-label" heading="SCAN NOW" href="/scan" variant="coral" />
  </>
));

export const WithoutLink = group(4, (): ReactElement => (
  <>
    <NavCard
      id="nav-card-single-without-link"
      heading="PDF REPORTS"
      label="COMING SOON"
      variant="muted"
    />
  </>
));

export const ScannerUseCases = group(5, (): ReactElement => (
  <>
    <NavCard
      id="nav-card-scanner-use-cases-scan-cta"
      heading="SCAN"
      label="CHECK YOUR WEBSITE"
      href="/scan"
      variant="coral"
    >
      38 AI readiness checkpoints across 5 categories.
    </NavCard>
    <NavCard
      id="nav-card-scanner-use-cases-rankings-cta"
      heading="RANKINGS"
      label="PUBLIC LEADERBOARD"
      href="/rankings"
      variant="teal"
    >
      See how websites compare on AI agent readiness.
    </NavCard>
    <NavCard
      id="nav-card-scanner-use-cases-reports-cta"
      heading="REPORTS"
      label="DETAILED ANALYSIS"
      href="/reports"
      variant="muted"
    >
      Download PDF reports with actionable recommendations.
    </NavCard>
  </>
));
