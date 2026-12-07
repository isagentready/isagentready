import type { ReactElement } from "react";
import { Card } from "../../src/cards/card.tsx";
import { group } from "../support.tsx";

export default {
  title: "Cards/Card",
  component: Card,
  parameters: {
    docs: {
      description: {
        component:
          "Rounded container (20px radius) with color variants, icon, actions, and footer slots. Signature bento grid element.",
      },
    },
  },
};

export const ColorVariants = group(0, (): ReactElement => (
  <>
    <Card id="card-color-variants-default" variant="default" title={<>DEFAULT</>}>
      Standard card with base background color.
    </Card>
    <Card id="card-color-variants-coral" variant="coral" title={<>CORAL</>}>
      Warm accent for alerts and highlights.
    </Card>
    <Card id="card-color-variants-teal" variant="teal" title={<>TEAL</>}>
      Brand primary for success states.
    </Card>
    <Card id="card-color-variants-cyan" variant="cyan" title={<>CYAN</>}>
      Cool accent for informational content.
    </Card>
    <Card id="card-color-variants-gold" variant="gold" title={<>GOLD</>}>
      Highlight accent for important categories.
    </Card>
    <Card id="card-color-variants-violet" variant="violet" title={<>VIOLET</>}>
      Purple accent for data visualizations.
    </Card>
    <Card id="card-color-variants-muted" variant="muted" title={<>MUTED</>}>
      Subtle background for secondary content.
    </Card>
  </>
));

export const WithIcon = group(1, (): ReactElement => (
  <>
    <Card
      id="card-with-icon-icon-discovery"
      icon="ph-robot-bold"
      variant="coral"
      title={<>AI DISCOVERY</>}
    >
      <div className="text-score text-3xl mt-2">85/100</div>
    </Card>
    <Card
      id="card-with-icon-icon-globe"
      icon="ph-globe-bold"
      variant="teal"
      title={<>SCAN RESULTS</>}
    >
      <div className="text-score text-3xl mt-2">78/100</div>
    </Card>
    <Card
      id="card-with-icon-icon-shield"
      icon="ph-shield-check-bold"
      variant="muted"
      title={<>SECURITY</>}
    >
      <div className="text-sm opacity-70">All checks passed</div>
    </Card>
  </>
));

export const WithActions = group(2, (): ReactElement => (
  <>
    <Card
      id="card-with-actions-actions-dropdown"
      icon="ph-chart-bar-bold"
      variant="coral"
      title={<>SCAN HISTORY</>}
      actions={
        <>
          <span className="text-label bg-current/10 px-3 py-1 rounded-full">this week</span>
        </>
      }
    >
      <div className="text-score text-3xl mt-2">12 scans</div>
    </Card>
    <Card
      id="card-with-actions-actions-categories"
      variant="violet"
      title={<>CATEGORY SCORES</>}
      actions={
        <>
          <span className="text-label bg-white/10 px-3 py-1 rounded-full">latest scan</span>
        </>
      }
    >
      <div className="flex gap-2 mt-3">
        <span className="bg-white/10 px-3 py-1.5 rounded-full text-sm">78%</span>
        <span className="bg-white/10 px-3 py-1.5 rounded-full text-sm">82%</span>
        <span className="bg-white/20 px-3 py-1.5 rounded-full text-sm font-bold">91%</span>
        <span className="bg-white/10 px-3 py-1.5 rounded-full text-sm">88%</span>
      </div>
    </Card>
  </>
));

export const WithFooter = group(3, (): ReactElement => (
  <>
    <Card
      id="card-with-footer-footer-text"
      variant="default"
      title={<>WEEKLY REPORT</>}
      footer={
        <>
          <span className="text-sm opacity-60">Growth vs. last week</span>
        </>
      }
    >
      <div className="text-score text-2xl">42 scans</div>
    </Card>
    <Card
      id="card-with-footer-footer-legend"
      variant="violet"
      title={<>SCORE DISTRIBUTION</>}
      footer={
        <>
          <div className="flex gap-4">
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-[#2DD4A8]"></span>
              <span className="text-xs">Green</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-[#FBBF24]"></span>
              <span className="text-xs">Orange</span>
            </span>
            <span className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full bg-[#E8614D]"></span>
              <span className="text-xs">Red</span>
            </span>
          </div>
        </>
      }
    >
      <div className="h-16 flex items-end gap-1">
        <div className="w-6 bg-[#2DD4A8]/60 rounded-t" style={{ height: "60%" }}></div>
        <div className="w-6 bg-[#2DD4A8]/60 rounded-t" style={{ height: "80%" }}></div>
        <div className="w-6 bg-[#2DD4A8] rounded-t" style={{ height: "100%" }}></div>
        <div className="w-6 bg-[#2DD4A8]/60 rounded-t" style={{ height: "70%" }}></div>
      </div>
    </Card>
  </>
));

export const Sizes = group(4, (): ReactElement => (
  <>
    <Card id="card-sizes-size-sm" size="sm" variant="muted" title={<>SMALL</>}>
      Compact 16px padding.
    </Card>
    <Card id="card-sizes-size-md" size="md" variant="muted" title={<>MEDIUM</>}>
      Standard 24px padding (default).
    </Card>
    <Card id="card-sizes-size-lg" size="lg" variant="muted" title={<>LARGE</>}>
      Spacious 32px padding.
    </Card>
  </>
));

export const Combined = group(5, (): ReactElement => (
  <>
    <Card
      id="card-single-combined"
      icon="ph-globe-bold"
      size="lg"
      variant="coral"
      title={<>SCAN OVERVIEW</>}
      actions={
        <>
          <span className="text-label bg-current/10 px-3 py-1 rounded-full">latest</span>{" "}
          <span className="text-label bg-current/10 px-3 py-1 rounded-full">all categories</span>
        </>
      }
      footer={
        <>
          <span className="text-sm opacity-70">Scanned 2 hours ago</span>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-4 mt-2">
        <div className="flex items-end gap-1">
          <div className="w-5 bg-current/30 rounded-t" style={{ height: "40px" }}></div>
          <div className="w-5 bg-current/30 rounded-t" style={{ height: "55px" }}></div>
          <div className="w-5 bg-current/30 rounded-t" style={{ height: "65px" }}></div>
          <div className="w-5 bg-current/30 rounded-t" style={{ height: "50px" }}></div>
          <div className="w-5 bg-current/60 rounded-t" style={{ height: "70px" }}></div>
          <div className="w-5 bg-current/30 rounded-t" style={{ height: "45px" }}></div>
          <div className="w-5 bg-current/30 rounded-t" style={{ height: "55px" }}></div>
        </div>
        <div>
          <div className="text-label opacity-70 mb-1">OVERALL SCORE</div>
          <div className="text-score text-2xl">78/100</div>
          <div className="text-label opacity-70 mt-3 mb-1">CHECKS PASSED</div>
          <div className="text-score text-2xl">31/38</div>
        </div>
      </div>
    </Card>
  </>
));

export const Navigable = group(6, (): ReactElement => (
  <>
    <Card id="card-single-navigable" href="/rankings" variant="default" title={<>RANKINGS</>}>
      <div className="text-sm opacity-70">View all scanned websites</div>
    </Card>
  </>
));

export const WithoutTitle = group(7, (): ReactElement => (
  <>
    <Card id="card-single-without-title" variant="default">
      Simple card content without a title header.
    </Card>
  </>
));
