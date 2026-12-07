/** The reason terms of the live verification print without text from the site. */
import { describe, expect, it } from "@effect/vitest";
import {
  InvalidJson,
  RequestRefused,
  TransportError,
  UnexpectedStatus,
} from "../../../src/fetch-errors.ts";
import { boundedFetchError, inspectTerm } from "../../../src/checkers/agent-protocols/inspect.ts";

describe("inspect", () => {
  it("prints the reason terms as Elixir atoms and tuples", () => {
    expect(inspectTerm({ _tag: "Atom", name: "invalid_sse_response" })).toBe(
      ":invalid_sse_response",
    );
    expect(
      inspectTerm({ _tag: "RequestFailed", error: new UnexpectedStatus({ status: 500 }) }),
    ).toBe("{:request_failed, {:unexpected_status, 500}}");
    expect(inspectTerm({ _tag: "RequestFailed", error: new InvalidJson({}) })).toBe(
      "{:request_failed, :invalid_json}",
    );
    expect(
      inspectTerm({
        _tag: "RequestFailed",
        error: new RequestRefused({ reason: "post_redirect_not_allowed" }),
      }),
    ).toBe("{:request_failed, :post_redirect_not_allowed}");
    expect(
      inspectTerm({
        _tag: "AuthenticationRequired",
        challenge: true,
        status: 401,
        method: "tools/list",
      }),
    ).toBe("{:authentication_required, 401}");
  });

  it("keeps the error code of a server out of the term", () => {
    expect(
      inspectTerm({ _tag: "Coded", name: "modern_discovery_error", code: "drop table users" }),
    ).toBe(":modern_discovery_error");
    expect(inspectTerm({ _tag: "Coded", name: "resource_read_error", code: -32_002 })).toBe(
      ":resource_read_error",
    );
  });

  it("prints a transport reason that is not one word as transport_error", () => {
    expect(
      inspectTerm({ _tag: "RequestFailed", error: new TransportError({ reason: "timeout" }) }),
    ).toBe("{:request_failed, %Req.TransportError{reason: :timeout}}");
    expect(
      boundedFetchError(new TransportError({ reason: "tls alert: Bad Thing from site" })),
    ).toEqual(new TransportError({ reason: "transport_error" }));
  });
});
