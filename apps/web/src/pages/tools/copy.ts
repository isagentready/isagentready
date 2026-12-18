/**
 * The copy of the free tool pages: the catalog of `IsagentreadyWeb.ToolCatalog`,
 * the rate limit text of `IsagentreadyWeb.ToolPage` and the error text of each
 * LiveView. All text comes from `@isagentready/i18n`.
 */
import { m } from "@isagentready/i18n";
import { displayText, inputHost } from "./display.ts";
import type { ToolAction, ViewFailure } from "./view.ts";

export type ToolKey = "robots" | "llms" | "structured-data";

type CatalogTool = {
  readonly key: ToolKey;
  readonly path: string;
  readonly icon: string;
  readonly label: () => string;
  readonly title: () => string;
  readonly description: () => string;
};

/** `ToolCatalog.tools/0`, in the order of the index page and the sitemap. */
export const toolCatalog: ReadonlyArray<CatalogTool> = [
  {
    key: "robots",
    path: "/tools/robots-txt-tester",
    icon: "ph-robot-bold",
    label: m.default_crawler_access_9907cd51,
    title: m.default_robots_txt_tester_593dd7bb,
    description: m.default_check_which_ai_crawlers_your_robots_b21ecd05,
  },
  {
    key: "llms",
    path: "/tools/llms-txt-generator",
    icon: "ph-file-text-bold",
    label: m.default_ai_discovery_47bd9907,
    title: m.default_llms_txt_generator_050d8774,
    description: m.default_draft_an_llms_txt_file_from_a8d9fc56,
  },
  {
    key: "structured-data",
    path: "/tools/structured-data-validator",
    icon: "ph-brackets-curly-bold",
    label: m.default_structured_data_e1fd5e94,
    title: m.default_structured_data_validator_fe9c320a,
    description: m.default_check_the_json_ld_on_a_3bf3dbae,
  },
];

export const catalogTool = (key: ToolKey): CatalogTool =>
  toolCatalog.find((tool) => tool.key === key) ?? {
    key,
    path: "/tools",
    icon: "ph-wrench-duotone",
    label: () => "",
    title: () => "",
    description: () => "",
  };

/** `ToolPage.rate_limit_message/1`: whole minutes, at least one. */
export const rateLimitMessage = (retryAfterSeconds: number): string =>
  m.default_you_ve_reached_the_limit_for_7821aa19({
    count: Math.max(Math.floor(retryAfterSeconds / 60), 1),
  });

/**
 * Where a page shows a failure, as the LiveView did: `form` below the form
 * (`form_error`, with `role="alert"`), `callout` in the warning callout
 * below the card (`fetch_error`).
 */
export type FailureNotice = { readonly placement: "form" | "callout"; readonly text: string };

/** The values that a failure text can name. */
type TextInput = {
  readonly domain: string;
  readonly status: number;
  readonly size: number;
  readonly retryAfter: number;
};

type FailureTexts = Partial<Record<ViewFailure["_tag"], (input: TextInput) => string>>;

/** The failures that read the same on each page. */
const sharedTexts: FailureTexts = {
  ToolRateLimited: ({ retryAfter }) => rateLimitMessage(retryAfter),
  ToolsBusy: () => m.web_the_free_tools_are_busy_please_97639a63(),
};

/** The failures that the visitor corrects in the field. The field shows an error edge. */
const inputFailures: ReadonlySet<ViewFailure["_tag"]> = new Set([
  "InvalidTarget",
  "EmptyInput",
  "InputTooLarge",
]);

export const isInputFailure = (failure: ViewFailure): boolean => inputFailures.has(failure._tag);

/** The failures that show below the form: the input failures and the rate limit. */
const formFailures: ReadonlySet<ViewFailure["_tag"]> = new Set([
  ...inputFailures,
  "ToolRateLimited",
]);

const textInput = (failure: ViewFailure, url: string): TextInput => ({
  domain: displayText(inputHost(url)),
  status: "status" in failure ? failure.status : 0,
  size: "maxBytes" in failure ? failure.maxBytes / 1024 : 0,
  retryAfter: "retryAfterSeconds" in failure ? failure.retryAfterSeconds : 0,
});

/**
 * The notice of a failure on a page with `texts`. A timeout of a paste shows
 * below the form, as `handle_async` of the paste did; a timeout of a fetch
 * shows in the callout. A failure without a text gets `fallback`.
 */
const noticeOf =
  (texts: FailureTexts, fallback: () => string) =>
  (failure: ViewFailure, action: ToolAction, url: string): FailureNotice => {
    const text = (sharedTexts[failure._tag] ?? texts[failure._tag])?.(textInput(failure, url));
    const below =
      formFailures.has(failure._tag) || (failure._tag === "ToolTimeout" && action === "paste");
    return { placement: below ? "form" : "callout", text: text ?? fallback() };
  };

/** `RobotsTesterLive`: `invalid_url_message/0`, `validate_paste/1` and `fetch_error_message/2`. */
export const robotsNotice = noticeOf(
  {
    InvalidTarget: () => m.default_enter_a_public_domain_such_as_4fc09c29(),
    EmptyInput: () => m.default_paste_the_contents_of_a_robots_6d4f72a4(),
    InputTooLarge: ({ size }) => m.default_paste_at_most_size_kb_of_affcecac({ size }),
    ToolTimeout: () => m.default_this_robots_txt_file_took_too_d5f75f8e(),
    Unreachable: ({ domain }) => m.default_we_could_not_reach_domain_check_109a22fa({ domain }),
    NotRobotsTxt: ({ domain }) =>
      m.default_domain_returned_an_html_page_instead_bb239d93({ domain }),
    RobotsServerError: ({ domain, status }) =>
      m.default_domain_returned_http_status_for_robots_f28fb680({ domain, status }),
    UnexpectedStatus: ({ domain, status }) =>
      m.default_domain_returned_http_status_for_robots_651e716e({ domain, status }),
  },
  m.default_the_robots_txt_request_failed_please_ff24daa2,
);

const llmsNoticeOf = noticeOf(
  {
    InvalidTarget: () => m.default_enter_a_public_domain_such_as_4fc09c29(),
    Unreachable: ({ domain }) => m.default_we_could_not_reach_domain_check_109a22fa({ domain }),
    ToolTimeout: ({ domain }) => m.default_domain_took_too_long_to_respond_5c99b9b4({ domain }),
    UnexpectedStatus: ({ domain, status }) =>
      m.default_domain_returned_http_status_for_its_6ee941ad({ domain, status }),
  },
  m.default_the_request_failed_please_try_again_33713639,
);

/** `LlmsTxtGeneratorLive`: the fetch errors of a prefill. */
export const llmsNotice = (failure: ViewFailure, url: string): FailureNotice =>
  llmsNoticeOf(failure, "fetch", url);

/** `StructuredDataValidatorLive`: the input checks and `fetch_error_message/2`. */
export const structuredDataNotice = noticeOf(
  {
    InvalidTarget: () => m.default_enter_a_public_url_such_as_53cafa1d(),
    EmptyInput: () => m.default_paste_html_or_json_ld_to_a85cb51e(),
    InputTooLarge: ({ size }) => m.default_paste_at_most_size_kb_of_24d46cdb({ size }),
    ToolTimeout: () => m.default_this_input_took_too_long_to_042ea250(),
    Unreachable: ({ domain }) => m.default_we_could_not_reach_domain_check_b798a625({ domain }),
    NotHtml: ({ domain }) => m.default_domain_did_not_return_an_html_75ed3c95({ domain }),
    UnexpectedStatus: ({ domain, status }) =>
      m.default_domain_returned_http_status_for_this_2cb3fd38({ domain, status }),
  },
  m.default_the_request_failed_please_try_again_33713639,
);

/** The text of the scan call to action of each tool page. */
export const scanCtaDescription = (key: ToolKey, count: number): string => {
  switch (key) {
    case "robots":
      return m.default_robots_txt_is_one_of_count_a514e299({ count });
    case "llms":
      return m.default_llms_txt_is_one_of_count_35cad1d7({ count });
    case "structured-data":
      return m.default_structured_data_is_one_of_the_959df2d6({ count });
    default: {
      const exhaustive: never = key;
      return exhaustive;
    }
  }
};
