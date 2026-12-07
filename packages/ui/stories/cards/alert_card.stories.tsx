import type { ReactElement } from "react";
import { AlertCard } from "../../src/cards/alert-card.tsx";
import { group } from "../support.tsx";

export default {
  title: "Cards/Alert Card",
  component: AlertCard,
  parameters: {
    docs: {
      description: {
        component:
          "Notification-style card with colored icon circle, bold title, and description. Used for scan results and status alerts.",
      },
    },
  },
};

export const Basic = group(0, (): ReactElement => (
  <>
    <AlertCard
      id="alert-card-single-basic"
      description="HTTPS, HSTS, and CSP headers are not configured. These are critical for AI agent trust verification."
      icon="ph-warning-circle-fill"
      title="MISSING SECURITY HEADERS"
    />
  </>
));

export const IconColors = group(1, (): ReactElement => (
  <>
    <AlertCard
      id="alert-card-icon-colors-default-icon"
      description="Analyzing across 5 categories."
      icon="ph-info-fill"
      iconColor="default"
      title="SCAN IN PROGRESS"
    />
    <AlertCard
      id="alert-card-icon-colors-coral-icon"
      description="3 critical issues found that require immediate attention."
      icon="ph-x-circle-fill"
      iconColor="coral"
      title="CRITICAL ISSUES"
    />
    <AlertCard
      id="alert-card-icon-colors-teal-icon"
      description="Your website passes all 38 AI readiness checkpoints."
      icon="ph-check-circle-fill"
      iconColor="teal"
      title="ALL CHECKS PASSED"
    />
    <AlertCard
      id="alert-card-icon-colors-gold-icon"
      description="Adding an llms.txt file helps AI agents understand your site's content."
      icon="ph-warning-circle-fill"
      iconColor="gold"
      title="NO LLMS.TXT FOUND"
    />
    <AlertCard
      id="alert-card-icon-colors-warning-icon"
      description="7 non-critical warnings found across your scan categories."
      icon="ph-warning-fill"
      iconColor="warning"
      title="WARNINGS DETECTED"
    />
    <AlertCard
      id="alert-card-icon-colors-error-icon"
      description="Missing HTTPS and security headers detected."
      icon="ph-shield-warning-fill"
      iconColor="error"
      title="SECURITY RISK"
    />
  </>
));

export const CardVariants = group(2, (): ReactElement => (
  <>
    <AlertCard
      id="alert-card-card-variants-dark-alert"
      description="JSON-LD detected but missing key Schema.org types for your content."
      icon="ph-warning-circle-fill"
      iconColor="gold"
      title="STRUCTURED DATA INCOMPLETE"
      variant="default"
    />
    <AlertCard
      id="alert-card-card-variants-default-alert"
      description="All categories have been analyzed."
      icon="ph-check-circle-fill"
      iconColor="teal"
      title="SCAN COMPLETE"
      variant="default"
    />
    <AlertCard
      id="alert-card-card-variants-muted-alert"
      description="Your scan is in the queue and will start shortly."
      icon="ph-clock-fill"
      iconColor="default"
      title="SCAN QUEUED"
      variant="muted"
    />
  </>
));

export const WithContent = group(3, (): ReactElement => (
  <>
    <AlertCard
      id="alert-card-single-with-content"
      icon="ph-robot-fill"
      iconColor="gold"
      title="AGENT PROTOCOL SUPPORT"
      variant="default"
    >
      <span className="text-sm opacity-70">
        {"No WebMCP manifest or A2A Agent Card found. Score: "}
      </span>
      <span className="text-sm font-mono bg-white/10 px-1.5 py-0.5 rounded">15/100</span>
      <span className="text-sm opacity-70"> for this category.</span>
    </AlertCard>
  </>
));

export const Navigable = group(4, (): ReactElement => (
  <>
    <AlertCard
      id="alert-card-single-navigable"
      description="See detailed breakdown of all checkpoints."
      icon="ph-chart-line-up-fill"
      iconColor="teal"
      href="/reports/123"
      title="VIEW FULL REPORT"
      variant="default"
    />
  </>
));

export const ScannerResult = group(5, (): ReactElement => (
  <>
    <AlertCard
      id="alert-card-single-scanner-result"
      description="No WebMCP manifest or A2A Agent Card found. Consider adding agent protocol support to improve AI accessibility."
      icon="ph-robot-fill"
      iconColor="coral"
      href="/scans/123/agent-protocols"
      title="AGENT PROTOCOLS"
      variant="default"
    />
  </>
));
