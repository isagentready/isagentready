/**
 * The adapter from the outbound transport (`lib/outbound-transport`) to the
 * `OutboundTransport` service of the scanner fetcher. The table in
 * docs/development/outbound-transport.md, section "The interface for the
 * scanner fetcher", gives each mapping.
 */
import type { IpAddress } from "@isagentready/outbound-transport/ip-address";
import type { RequestError } from "@isagentready/outbound-transport/errors";
import { OutboundTransport as PinnedTransport } from "@isagentready/outbound-transport";
import {
  BodyTooLarge,
  type FetchError,
  InvalidResponse,
  RequestRefused,
  TransportError,
} from "@isagentready/scanner/fetch-errors";
import {
  OutboundTransport as ScannerTransport,
  type OutboundTransportShape,
  type TransportRequest,
} from "@isagentready/scanner/fetcher";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

type RefusalReason = RequestRefused["reason"];

/** A failure that the scanner fetcher never causes. It is a defect of the adapter or the fetcher. */
const unexpected = (error: RequestError): Effect.Effect<never> =>
  Effect.die(new Error(`The outbound transport refused a scanner request: ${error._tag}`));

const refused = (reason: RefusalReason): Effect.Effect<never, FetchError> =>
  Effect.fail(new RequestRefused({ reason }));

/** The reasons that the redirect validator of the scanner fetcher can give. */
const validatorReasons: ReadonlyArray<RefusalReason> = ["cross_site_redirect"];

const isValidatorReason = (reason: string): reason is RefusalReason =>
  Arr.some(validatorReasons, (known) => known === reason);

/** The transport refusals that map one to one to a `RequestRefused` reason. */
const refusals: Readonly<Partial<Record<RequestError["_tag"], RefusalReason>>> = {
  "@isagentready/outbound-transport/InvalidUrl": "invalid_url",
  "@isagentready/outbound-transport/InvalidScheme": "invalid_scheme",
  "@isagentready/outbound-transport/MissingHost": "missing_host",
  "@isagentready/outbound-transport/UrlHasCredentials": "url_has_credentials",
  "@isagentready/outbound-transport/InvalidPort": "invalid_port",
  "@isagentready/outbound-transport/PrivateAddress": "private_ip",
  "@isagentready/outbound-transport/RedirectLoop": "redirect_loop",
  "@isagentready/outbound-transport/TooManyRedirects": "too_many_redirects",
  "@isagentready/outbound-transport/InvalidRedirect": "invalid_redirect",
  "@isagentready/outbound-transport/RedirectDowngrade": "redirect_downgrade",
  "@isagentready/outbound-transport/CrossOriginRedirect": "cross_origin_redirect",
  "@isagentready/outbound-transport/PostRedirectNotAllowed": "post_redirect_not_allowed",
};

/** The response failures that map to an `InvalidResponse` reason. */
const invalidResponses: Readonly<Partial<Record<RequestError["_tag"], InvalidResponse["reason"]>>> =
  {
    "@isagentready/outbound-transport/InvalidContentLength": "invalid_content_length",
    "@isagentready/outbound-transport/InvalidContentEncoding": "invalid_content_encoding",
    "@isagentready/outbound-transport/UnsupportedContentEncoding": "unsupported_content_encoding",
  };

/**
 * Maps one transport failure to the scanner error with the same Elixir term.
 * `RequestBodyTooLarge`, `RequestBodyNotAllowed`, `InvalidTotalTimeout` and
 * `RedirectPolicyFailed` are inputs that the scanner fetcher never sends:
 * they are defects.
 */
export const toFetchError = (error: RequestError): Effect.Effect<never, FetchError> => {
  const refusal = refusals[error._tag];
  if (refusal !== undefined) {
    return refused(refusal);
  }
  const invalid = invalidResponses[error._tag];
  if (invalid !== undefined) {
    return Effect.fail(new InvalidResponse({ reason: invalid }));
  }
  switch (error._tag) {
    case "@isagentready/outbound-transport/RedirectRefused":
      return isValidatorReason(error.reason) ? refused(error.reason) : unexpected(error);
    case "@isagentready/outbound-transport/BodyTooLarge":
      return Effect.fail(new BodyTooLarge({ limit: error.limit }));
    case "@isagentready/outbound-transport/TransportError":
      return Effect.fail(new TransportError({ reason: error.reason }));
    default:
      return unexpected(error);
  }
};

interface AdapterOptions {
  /** Addresses that pass the address policy. Empty in production. */
  readonly trustedAddresses: ReadonlyArray<IpAddress>;
}

/** The scanner transport on the pinned outbound transport. */
const makeScannerTransport = (
  transport: PinnedTransport["Service"],
  options: AdapterOptions,
): OutboundTransportShape => ({
  exchange: (request: TransportRequest) =>
    transport
      .request(request.url, request.method, {
        headers: request.headers,
        ...(request.body === undefined ? {} : { body: request.body }),
        ...(request.sameOrigin === undefined ? {} : { sameOrigin: request.sameOrigin }),
        ...(request.redirectValidator === undefined
          ? {}
          : {
              redirectValidator: (url: string) => {
                const validator = request.redirectValidator;
                return validator === undefined ? undefined : validator(url)?.reason;
              },
            }),
        connectTimeoutMillis: request.connectTimeoutMillis,
        receiveTimeoutMillis: request.receiveTimeoutMillis,
        totalTimeoutMillis: request.totalTimeoutMillis,
        maxBodySize: request.maxBodySize,
        maxRedirects: request.maxRedirects,
        maxRetries: request.maxRetries,
        allowHttpsDowngrade: request.allowHttpsDowngrade,
        trustedAddresses: options.trustedAddresses,
      })
      .pipe(
        Effect.map((response) => ({
          status: response.status,
          headers: response.headers,
          body: response.body,
          final_url: response.finalUrl,
        })),
        Effect.catch(toFetchError),
      ),
  tcpReachable: (url, connectTimeoutMillis) =>
    transport.tcpReachable(url, {
      connectTimeoutMillis,
      trustedAddresses: options.trustedAddresses,
    }),
});

/** The scanner `OutboundTransport` layer on the pinned transport. */
export const scannerTransportLayer = (
  options: AdapterOptions,
): Layer.Layer<ScannerTransport, never, PinnedTransport> =>
  Layer.effect(
    ScannerTransport,
    Effect.map(Effect.service(PinnedTransport), (transport) =>
      makeScannerTransport(transport, options),
    ),
  );
