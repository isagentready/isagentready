/**
 * The server functions of the free tool pages. With JavaScript, a page sends
 * its form through `runTool` and shows the result without a reload. Without
 * JavaScript, the form posts to the page, and the POST handler of the route
 * calls the same `serveTool`.
 */
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { serveTool } from "../../server/tool-post.ts";
import { renderLlms } from "../../server/tools.ts";
import { llmsFields, toolCall, type ToolCall } from "./tool-call.ts";
import type { ToolView } from "./view.ts";

/** Runs a tool form. The bounds are those of the POST handler. */
export const runTool = createServerFn({ method: "POST" })
  .validator((input: unknown): ToolCall | null => toolCall(input))
  .handler(async ({ data }): Promise<ToolView | null> =>
    data === null
      ? null
      : serveTool(
          getRequest(),
          data.kind,
          new URLSearchParams(data.fields.map(([name, value]) => [name, value])),
          data.locale,
        ),
  );

/**
 * Renders the llms.txt text of the fields, as the `update` event of the
 * LiveView did. It makes no request and spends no quota: the pipeline bounds
 * the body to 1 MiB, and the work is one pass over at most 56 200 characters.
 */
export const renderLlmsText = createServerFn({ method: "POST" })
  .validator(llmsFields)
  .handler(async ({ data }): Promise<string | null> => renderLlms(data));
