import { describe, expect, it } from "vite-plus/test";
import { m } from "@isagentready/i18n";
import { categoryLabel, profileLabel } from "../src/pages/methodology-labels.ts";

describe("profileLabel", () => {
  it("maps each known profile id to its localized label", () => {
    expect(profileLabel("ai_search_visibility")).toBe(m.default_ai_search_visibility_afe7be35());
    expect(profileLabel("browser_agent_usability")).toBe(
      m.default_browser_agent_usability_8ca744ba(),
    );
    expect(profileLabel("api_tool_readiness")).toBe(m.default_api_and_tool_readiness_1fb1553e());
    expect(profileLabel("agentic_commerce")).toBe(m.default_agentic_commerce_32bbcb03());
  });

  it("keeps an unknown profile id instead of labeling it as Agentic commerce", () => {
    expect(profileLabel("future_profile")).toBe("future_profile");
  });
});

describe("categoryLabel", () => {
  it.each([
    ["access_discovery", m.scanner_access_and_discovery_d295a9ee()],
    ["readable_content", m.scanner_readable_content_6d4d8afe()],
    ["interaction", m.scanner_interaction_26d58a69()],
    ["agent_interfaces", m.scanner_agent_interfaces_dc97bf10()],
    ["discovery", m.default_ai_content_discovery_8382e3c2()],
    ["structured_data", m.default_ai_search_signals_0758cefe()],
    ["semantics", m.default_content_semantics_d93b8f4b()],
    ["agent_protocols", m.default_agent_protocols_da5d0725()],
    ["security", m.default_security_trust_aa081401()],
  ])("maps %s to its localized label", (id, expected) => {
    expect(categoryLabel(id)).toBe(expected);
  });

  it("keeps an unknown category id instead of labeling it as Security & trust", () => {
    expect(categoryLabel("future_category")).toBe("future_category");
    expect(categoryLabel("constructor")).toBe("constructor");
  });
});
