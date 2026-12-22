/** The behavior of the fake host for one view. The page holds it as JSON. */
import type { Fields } from "../src/values.ts";

/** The answer of the host to one request of the view. `silent`: no answer. */
export type HostReply =
  | { readonly kind: "result"; readonly result: Fields; readonly afterMs?: number }
  | {
      readonly kind: "error";
      readonly code: number;
      readonly message: string;
      readonly afterMs?: number;
    }
  | { readonly kind: "silent" }
  /** One answer for each call. The last answer is also for each later call. */
  | { readonly kind: "sequence"; readonly replies: ReadonlyArray<HostReply> };

/**
 * - `strict` follows the protocol: it answers `ui/initialize`, and sends the
 *   tool input and the tool result only after `ui/notifications/initialized`.
 * - `legacy` ignores the bridge. It posts one message after the load.
 */
export type HostProtocol =
  | { readonly mode: "strict"; readonly toolInput: Fields; readonly toolResult: Fields | null }
  | { readonly mode: "legacy"; readonly message: Fields };

export interface FakeHostSetup {
  /** The HTML of the view. */
  readonly view: string;
  readonly protocol: HostProtocol;
  readonly hostContext: Fields;
  readonly hostCapabilities: Fields;
  /**
   * The answers, by method. A tool has the key `tools/call <name>`. Without an
   * entry, the host accepts `ui/open-link` (with the capability) and
   * `ui/update-model-context`, and refuses each other request.
   */
  readonly replies?: Readonly<Record<string, HostReply>>;
  /** `ui.csp.resourceDomains` of the resource: the origins of its images, styles, scripts and fonts. */
  readonly resourceDomains?: ReadonlyArray<string>;
  /** The host answers each size with a `host-context-changed` that holds its dimensions. */
  readonly echoSize?: boolean;
  /** A script that runs in the view before the script of the view. */
  readonly before?: string;
}

/** The data of the page: its states by name. The toolbar selects one. */
export interface FakeHostPage {
  readonly states: Readonly<Record<string, FakeHostSetup>>;
  readonly toolbar: boolean;
}
