/** The data of the private order page. The route imports it, and the browser gets a call of it. */
import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader, setResponseStatus } from "@tanstack/react-start/server";
import { orderRequest } from "../pages/site-audit.tsx";
import { PRIVATE_MARK } from "../shell/site-audit-session.ts";
import { workerEnv } from "./env.ts";
import { internalApi } from "./internal-api.ts";
import { loadOrderPage, type OrderLoad } from "./site-audits.ts";

/** The view of the order for the token of this browser. */
export const loadAuditOrder = createServerFn({ method: "GET" })
  .validator(orderRequest)
  .handler(async ({ data }): Promise<OrderLoad> => {
    // The pipeline gives this answer the private headers of the audit pages.
    setResponseHeader(PRIVATE_MARK, "1");
    const load = await loadOrderPage(internalApi(workerEnv()), getRequest(), data);
    if (load.kind === "unavailable") {
      setResponseStatus(503);
    }
    return load;
  });
