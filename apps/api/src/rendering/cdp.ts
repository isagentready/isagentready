/**
 * A small Chrome DevTools Protocol client over one WebSocket. It sends a
 * command, waits for the answer with the same id, and gives each event to the
 * listeners. Only the commands of `printer.ts` use it, so it needs no
 * library: the binding of Browser Rendering gives a raw CDP WebSocket.
 */
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The part of a WebSocket that the client uses. */
export interface CdpSocket {
  readonly send: (message: string) => void;
  /** Registers the one listener of the incoming text messages. */
  readonly onMessage: (listener: (message: string) => void) => void;
  /** Registers the one listener of the end of the connection. */
  readonly onClose: (listener: () => void) => void;
  readonly close: () => void;
}

/** A command failed, the connection ended, or an answer had an unknown form. */
export class CdpFailed extends Schema.TaggedError<CdpFailed>()("@isagentready/api/CdpFailed", {
  method: Schema.String,
  reason: Schema.String,
}) {}

interface CdpEvent {
  readonly method: string;
  readonly params: Readonly<Record<string, unknown>>;
  readonly sessionId: string | undefined;
}

export interface Cdp {
  readonly call: (
    method: string,
    params: Readonly<Record<string, unknown>>,
    sessionId?: string,
  ) => Effect.Effect<Readonly<Record<string, unknown>>, CdpFailed>;
  /** Sends a command and does not wait for its answer. */
  readonly send: (
    method: string,
    params: Readonly<Record<string, unknown>>,
    sessionId?: string,
  ) => void;
  readonly onEvent: (listener: (event: CdpEvent) => void) => void;
  readonly close: Effect.Effect<void>;
}

const Incoming = Schema.Struct({
  id: Schema.optionalKey(Schema.Int),
  method: Schema.optionalKey(Schema.String),
  params: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  result: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  error: Schema.optionalKey(Schema.Struct({ message: Schema.String })),
  sessionId: Schema.optionalKey(Schema.String),
});

const decodeIncoming = Schema.decodeUnknownOption(Schema.fromJsonString(Incoming));

const Outgoing = Schema.Struct({
  id: Schema.Int,
  method: Schema.String,
  params: Schema.Record(Schema.String, Schema.Unknown),
  sessionId: Schema.optionalKey(Schema.String),
});

const encodeOutgoing = Schema.encodeOption(Schema.fromJsonString(Outgoing));

type Pending = Deferred.Deferred<Readonly<Record<string, unknown>>, CdpFailed>;

/** A client on the socket. The caller closes it. */
export const makeCdp = (socket: CdpSocket): Cdp => {
  const pending = new Map<number, { readonly method: string; readonly deferred: Pending }>();
  const listeners: Array<(event: CdpEvent) => void> = [];
  let nextId = 1;
  let closed = false;

  const failAll = (reason: string): void => {
    for (const [, entry] of pending) {
      Deferred.doneUnsafe(
        entry.deferred,
        Effect.fail(new CdpFailed({ method: entry.method, reason })),
      );
    }
    pending.clear();
  };

  socket.onMessage((text) => {
    const message = decodeIncoming(text);
    if (Option.isNone(message)) {
      return;
    }
    const { id, method, params, result, error, sessionId } = message.value;
    if (id !== undefined) {
      const entry = pending.get(id);
      pending.delete(id);
      if (entry !== undefined) {
        Deferred.doneUnsafe(
          entry.deferred,
          error === undefined
            ? Effect.succeed(result ?? {})
            : Effect.fail(new CdpFailed({ method: entry.method, reason: error.message })),
        );
      }
      return;
    }
    if (method !== undefined) {
      for (const listener of listeners) {
        listener({ method, params: params ?? {}, sessionId });
      }
    }
  });
  socket.onClose(() => {
    closed = true;
    failAll("connection closed");
  });

  const send = (
    method: string,
    params: Readonly<Record<string, unknown>>,
    sessionId?: string,
  ): number => {
    const id = nextId;
    nextId += 1;
    const text = encodeOutgoing(
      sessionId === undefined ? { id, method, params } : { id, method, params, sessionId },
    );
    if (Option.isSome(text)) {
      socket.send(text.value);
    }
    return id;
  };

  return {
    call: (method, params, sessionId) =>
      Effect.gen(function* () {
        if (closed) {
          return yield* new CdpFailed({ method, reason: "connection closed" });
        }
        const deferred = yield* Deferred.make<Readonly<Record<string, unknown>>, CdpFailed>();
        const id = yield* Effect.try({
          try: () => send(method, params, sessionId),
          catch: (cause) => new CdpFailed({ method, reason: String(cause) }),
        });
        pending.set(id, { method, deferred });
        return yield* Deferred.await(deferred);
      }),
    send: (method, params, sessionId) => {
      if (!closed) {
        send(method, params, sessionId);
      }
    },
    onEvent: (listener) => {
      listeners.push(listener);
    },
    close: Effect.sync(() => {
      closed = true;
      failAll("connection closed");
      socket.close();
    }),
  };
};
