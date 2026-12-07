/**
 * The outbound transport on Node: the policy layer on the Node client, the
 * Node resolver and the Node TCP probe.
 */
import * as Layer from "effect/Layer";
import { type OutboundTransport, outboundTransportLayer } from "../OutboundTransport.ts";
import { nodeHttpClientLayer } from "./NodeHttpClient.ts";
import { nodeResolverLayer } from "./NodeResolver.ts";
import { nodeTcpProbeLayer } from "./NodeTcpProbe.ts";

export const nodeOutboundTransportLayer: Layer.Layer<OutboundTransport> =
  outboundTransportLayer.pipe(
    Layer.provide(Layer.mergeAll(nodeHttpClientLayer, nodeResolverLayer, nodeTcpProbeLayer)),
  );

/** The Node seams one by one, for a transport that replaces one of them in a test. */
export { nodeHttpClientLayer, nodeResolverLayer, nodeTcpProbeLayer };
