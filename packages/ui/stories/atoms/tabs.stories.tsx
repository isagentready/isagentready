import type { ReactElement } from "react";
import { Tabs } from "../../src/atoms/tabs.tsx";
import { group, Template } from "../support.tsx";

export default {
  title: "Atoms/Tabs",
  component: Tabs,
  parameters: {
    docs: {
      description: {
        component:
          'Horizontal bar of choices. mode="tabs" renders a tablist that controls panels; mode="toggle" renders a radio group for filters and switches. Supports default, pill, underline, and chip variants with optional icons and badges.',
      },
    },
  },
};

export const Default = group(0, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <Tabs
        id="tabs-single-default"
        active="discovery"
        ariaLabel="Sections"
        mode="toggle"
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "discovery", label: "Discovery" },
          { id: "search", label: "Structured" },
          { id: "semantics", label: "Semantics" },
          { id: "api", label: "Protocols" },
          { id: "security", label: "Security" },
        ]}
      />
    </Template>
  </>
));

export const Pill = group(1, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <Tabs
        id="tabs-single-pill"
        active="discovery"
        ariaLabel="Sections"
        mode="toggle"
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "discovery", label: "Discovery" },
          { id: "search", label: "Structured" },
          { id: "semantics", label: "Semantics" },
          { id: "api", label: "Protocols" },
          { id: "security", label: "Security" },
        ]}
        variant="pill"
      />
    </Template>
  </>
));

export const Underline = group(2, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <Tabs
        id="tabs-single-underline"
        active="search"
        ariaLabel="Sections"
        mode="toggle"
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "discovery", label: "Discovery" },
          { id: "search", label: "Structured" },
          { id: "semantics", label: "Semantics" },
          { id: "api", label: "Protocols" },
          { id: "security", label: "Security" },
        ]}
        variant="underline"
      />
    </Template>
  </>
));

export const WithIcons = group(3, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <Tabs
        id="tabs-single-with-icons"
        active="discovery"
        ariaLabel="Sections"
        mode="toggle"
        tabs={[
          { icon: "ph-chart-pie", id: "overview", label: "Overview" },
          { icon: "ph-magnifying-glass", id: "discovery", label: "Discovery" },
          { icon: "ph-code", id: "search", label: "Structured" },
          { icon: "ph-text-aa", id: "semantics", label: "Semantics" },
          { icon: "ph-plugs-connected", id: "api", label: "Protocols" },
          { icon: "ph-shield-check", id: "security", label: "Security" },
        ]}
      />
    </Template>
  </>
));

export const WithBadges = group(4, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <Tabs
        id="tabs-single-with-badges"
        active="discovery"
        ariaLabel="Sections"
        mode="toggle"
        tabs={[
          { id: "overview", label: "Overview" },
          { badge: "78", icon: "ph-magnifying-glass", id: "discovery", label: "Discovery" },
          { badge: "65", icon: "ph-code", id: "search", label: "Structured" },
          { badge: "82", icon: "ph-text-aa", id: "semantics", label: "Semantics" },
          { badge: "45", icon: "ph-plugs-connected", id: "api", label: "Protocols" },
          { badge: "91", icon: "ph-shield-check", id: "security", label: "Security" },
        ]}
        variant="pill"
      />
    </Template>
  </>
));

export const Chip = group(5, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <Tabs
        id="tabs-single-chip"
        active="claude"
        ariaLabel="Platform"
        mode="toggle"
        tabs={[
          { id: "claude", label: "Claude Code" },
          { id: "cursor", label: "Cursor" },
          { id: "codex", label: "Codex CLI" },
        ]}
        variant="chip"
      />
    </Template>
  </>
));

export const Small = group(6, (): ReactElement => (
  <>
    <Template className="max-w-2xl">
      <Tabs
        id="tabs-single-small"
        active="overview"
        ariaLabel="Sections"
        mode="toggle"
        size="sm"
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "details", label: "Details" },
          { id: "history", label: "History" },
        ]}
      />
    </Template>
  </>
));
