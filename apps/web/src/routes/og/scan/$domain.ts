import { createFileRoute } from "@tanstack/react-router";
import { workerEnv } from "../../../server/env.ts";
import { ogImageResponse } from "../../../server/rendering.ts";

/** Phoenix: `GET /og/scan/:domain`. The API Worker renders and stores the image. */
export const Route = createFileRoute("/og/scan/$domain")({
  server: {
    handlers: {
      GET: ({ request, params }) => ogImageResponse(workerEnv().API, request, params.domain),
    },
  },
});
