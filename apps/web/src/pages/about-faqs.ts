/**
 * The questions of the about page. A port of `AboutLive.faqs/1`. The page, its FAQPage JSON-LD
 * and its Markdown representation use the same list.
 */
import { m } from "@isagentready/i18n";
import type { SiteKey } from "../shell/site.ts";

export type Faq = { readonly question: string; readonly answer: string };

const mainFaqs = (): ReadonlyArray<Faq> => [
  {
    question: m.default_what_does_isagentready_scan_6ee4b734(),
    answer: m.web_isagentready_reports_three_purpose_profiles_and_04026e77(),
  },
  {
    question: m.default_how_is_the_ai_readiness_score_2c67f9ff(),
    answer: m.web_each_category_receives_a_0_100_c1fc39e3(),
  },
  {
    question: m.default_is_isagentready_free_to_use_42e7b18a(),
    answer: m.default_yes_isagentready_is_completely_free_scan_c4175adc(),
  },
  {
    question: m.default_what_is_llms_txt_and_why_0f538524(),
    answer: m.default_llms_txt_is_a_plain_text_497d3164(),
  },
  {
    question: m.default_what_are_ai_agent_protocols_like_098a9f58(),
    answer: m.default_webmcp_web_model_context_protocol_and_7e943655(),
  },
  {
    question: m.default_what_s_the_difference_between_ai_70330c6e(),
    answer: m.default_ai_crawlers_retrieve_public_pages_at_cea5a8e2(),
  },
  {
    question: m.default_how_can_i_improve_my_ai_b7928039(),
    answer: m.default_start_with_your_scan_s_quick_76d626bd(),
  },
  {
    question: m.default_can_i_scan_and_fix_issues_1b6186dd(),
    answer: m.default_yes_install_the_isagentready_mcp_server_53069ebb(),
  },
  {
    question: m.default_why_does_structured_data_matter_for_6ff976d4(),
    answer: m.default_structured_data_such_as_json_ld_33ae4c0f(),
  },
];

/** The questions of webmcpaudit.com. Phoenix writes them in English only, outside Gettext. */
const webMcpFaqs = (checkpointCount: number): ReadonlyArray<Faq> => [
  {
    question: "What is WebMCP?",
    answer:
      "WebMCP (Web Model Context Protocol) is a standard that lets websites expose their functionality as tools that AI agents can call. Using HTML form attributes or document.modelContext.registerTool(), you declare what actions your site supports, such as searching, booking, or submitting forms, so agents can interact with your site programmatically.",
  },
  {
    question: "What is A2A (Agent-to-Agent)?",
    answer:
      "A2A is Google's Agent-to-Agent protocol. An Agent Card at /.well-known/agent.json describes your site's capabilities, supported interaction modes, and skills in a machine-readable format. It lets AI agents discover what your site can do before attempting to interact with it.",
  },
  {
    question: "What is MCP Discovery?",
    answer:
      "MCP (Model Context Protocol) Discovery via /.well-known/mcp.json lets AI agents find your MCP server endpoint. MCP is Anthropic's protocol for tool-use interactions: agents connect to your MCP server to call tools, access resources, and complete tasks on behalf of users.",
  },
  {
    question: "How are these emerging protocols assessed?",
    answer:
      "WebMCP, A2A, and MCP Discovery are emerging protocols with changing implementations and adoption. IsAgentReady reports their observed evidence and maturity without claiming a universal adoption rate or predicting a competitive outcome.",
  },
  {
    question: "How is the WebMCP Audit score calculated?",
    answer:
      "The audit score is the Agent interfaces category of methodology 2027-01: OpenAPI, live OpenAPI and MCP verification, API error responses, and agent auth metadata. It applies only when the site advertises an interface. WebMCP forms, JavaScript tools, form quality, and interactive coverage are shown separately as experimental evidence and do not affect the score.",
  },
  {
    question: "What's the difference between WebMCP Audit and IsAgentReady?",
    answer: `WebMCP Audit focuses on the browser tools and machine interfaces agents use to interact with your site. IsAgentReady adds access and discovery, readable content, and interaction, across ${checkpointCount} checks of methodology 2027-01.`,
  },
];

export const aboutFaqs = (site: SiteKey, checkpointCount: number): ReadonlyArray<Faq> =>
  site === "webmcpaudit" ? webMcpFaqs(checkpointCount) : mainFaqs();

/** The FAQPage node of the JSON-LD. */
export const faqJsonLd = (faqs: ReadonlyArray<Faq>): Readonly<Record<string, unknown>> => ({
  "@type": "FAQPage",
  mainEntity: faqs.map((faq) => ({
    "@type": "Question",
    name: faq.question,
    acceptedAnswer: { "@type": "Answer", text: faq.answer },
  })),
});
