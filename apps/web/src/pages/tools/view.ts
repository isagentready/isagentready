/**
 * The data of a tool page: what the visitor posted and what the tool gave.
 * The page component renders it. Types only, so the browser bundle imports
 * no schema.
 */
import type {
  LlmsReply,
  RobotsReply,
  StructuredDataReply,
  ToolFailure,
} from "@isagentready/tools/wire";

export type ToolKind = "robots" | "llms" | "structured-data";

/** The form that a visitor posted. `update` renders the llms.txt fields without a request. */
export type ToolAction = "fetch" | "paste" | "update";

/** The API did not answer with a reply of the wire format. */
type RequestFailed = { readonly _tag: "RequestFailed" };

export type ViewFailure = ToolFailure | RequestFailed;

/** The editable fields of the llms.txt generator, in form order. */
export const fieldNames = ["name", "summary", "details", "sections"] as const;

export type LlmsFields = { readonly [Name in (typeof fieldNames)[number]]: string };

export const emptyFields: LlmsFields = { name: "", summary: "", details: "", sections: "" };

/** `fieldLimits` of the generator, for the `maxlength` of each field. A test keeps them equal. */
export const llmsFieldLimits: Readonly<Record<(typeof fieldNames)[number], number>> = {
  name: 200,
  summary: 1_000,
  details: 5_000,
  sections: 50_000,
};

export type RobotsView = {
  readonly kind: "robots";
  readonly input: {
    readonly action: ToolAction;
    readonly url: string;
    readonly path: string;
    readonly body: string;
  };
  readonly reply: RobotsReply | RequestFailed;
};

export type LlmsView = {
  readonly kind: "llms";
  readonly input: { readonly url: string; readonly fields: LlmsFields };
  /** `null` for a field update, which makes no request. */
  readonly reply: LlmsReply | RequestFailed | null;
  /** The llms.txt text, or `null` without a site name. */
  readonly output: string | null;
};

export type StructuredDataView = {
  readonly kind: "structured-data";
  readonly input: { readonly action: ToolAction; readonly url: string; readonly body: string };
  readonly reply: StructuredDataReply | RequestFailed;
};

export type ToolView = RobotsView | LlmsView | StructuredDataView;

const requestFailed: RequestFailed = { _tag: "RequestFailed" };

/** The view of a request that failed before a reply: the API or the page refused it. */
export const requestFailedView = (kind: ToolKind): ToolView => {
  switch (kind) {
    case "robots":
      return {
        kind,
        input: { action: "fetch", url: "", path: "", body: "" },
        reply: requestFailed,
      };
    case "llms":
      return { kind, input: { url: "", fields: emptyFields }, reply: requestFailed, output: null };
    case "structured-data":
      return { kind, input: { action: "fetch", url: "", body: "" }, reply: requestFailed };
    default: {
      const exhaustive: never = kind;
      return exhaustive;
    }
  }
};
