import { createFileRoute } from "@tanstack/react-router";
import { getLegacyUnsubscribe, postOneClickUnsubscribe } from "../../server/leads-handlers.ts";

/**
 * Phoenix: `POST /unsubscribe/:token` (`LeadController.one_click_unsubscribe`, RFC 8058)
 * and `GET /unsubscribe/:token` (301 to `/en/unsubscribe/:token` without side effects).
 */
export const Route = createFileRoute("/unsubscribe/$token")({
  server: {
    handlers: {
      GET: ({ params }) => getLegacyUnsubscribe(params.token),
      POST: ({ request, params }) => postOneClickUnsubscribe(request, params.token),
    },
  },
});
