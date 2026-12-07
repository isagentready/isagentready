import { createFileRoute } from "@tanstack/react-router";
import { workerEnv } from "../../../server/env.ts";
import { internalApi } from "../../../server/internal-api.ts";
import { reportDownload } from "../../../server/rendering.ts";
import { reportLinkDocument } from "../../../server/report-link-document.tsx";

/**
 * Phoenix: `GET /:locale/reports/:token`. The PDF comes from the API Worker. A link that gives
 * no PDF gets its own document with the message and the status, without the token.
 */
export const Route = createFileRoute("/$locale/reports/$token")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const result = await reportDownload(internalApi(workerEnv()), request, params.token);
        return result.kind === "pdf"
          ? result.response
          : reportLinkDocument(params.locale, result.status);
      },
    },
  },
});
