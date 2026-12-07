/**
 * The rules of the render gate: the browser sessions that run at the same
 * time, and the renders of one UTC day. One Durable Object (`RenderGate`)
 * keeps the state and runs one call at a time, so two calls cannot both take
 * the last slot. Browser Rendering bills each second of a session, so the
 * gate bounds the cost of a burst and of a day.
 */
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

export interface GatePolicy {
  /** The holders at the same time. */
  readonly capacity: number;
  /** A slot that its holder does not release ends after this time. */
  readonly leaseMs: number;
  /** The new holders of one UTC day. A renewal of a holder does not count. */
  readonly dailyBudget: number;
}

export const GateState = Schema.Struct({
  /** The holder of each slot and the end of its lease. */
  slots: Schema.Record(Schema.String, Schema.Finite),
  /** The UTC day of `counted`, as `YYYY-MM-DD`. */
  day: Schema.String,
  /** The holders that took a slot on `day`. */
  counted: Schema.Array(Schema.String),
});

export type GateState = typeof GateState.Type;

export type GateDecision =
  | { readonly _tag: "Granted" }
  | { readonly _tag: "Busy"; readonly retryAfterMs: number }
  | { readonly _tag: "OverBudget"; readonly retryAfterMs: number };

const DAY_MS = 86_400_000;

export const emptyGate: GateState = { slots: {}, day: "", counted: [] };

const dayOf = (millis: number): string => DateTime.formatIsoDateUtc(DateTime.makeUnsafe(millis));

const live = (slots: GateState["slots"], now: number): GateState["slots"] =>
  Record.filter(slots, (until) => until > now);

/** Asks for a slot. A holder with a slot renews its lease. */
export const acquire = (
  state: GateState,
  holder: string,
  now: number,
  policy: GatePolicy,
): { readonly state: GateState; readonly decision: GateDecision } => {
  const day = dayOf(now);
  const counted = state.day === day ? state.counted : [];
  const slots = live(state.slots, now);
  if (Record.has(slots, holder)) {
    return {
      state: { slots: Record.set(slots, holder, now + policy.leaseMs), day, counted },
      decision: { _tag: "Granted" },
    };
  }
  const known = Arr.contains(counted, holder);
  if (!known && counted.length >= policy.dailyBudget) {
    return {
      state: { slots, day, counted },
      decision: { _tag: "OverBudget", retryAfterMs: (Math.floor(now / DAY_MS) + 1) * DAY_MS - now },
    };
  }
  const ends = Record.values(slots);
  if (ends.length >= policy.capacity) {
    return {
      state: { slots, day, counted },
      decision: {
        _tag: "Busy",
        retryAfterMs: Math.max(
          Arr.reduce(ends, Infinity, (first, end) => Math.min(first, end)) - now,
          1,
        ),
      },
    };
  }
  return {
    state: {
      slots: Record.set(slots, holder, now + policy.leaseMs),
      day,
      counted: known ? counted : Arr.append(counted, holder),
    },
    decision: { _tag: "Granted" },
  };
};

/** Frees the slot of the holder. A release of a free slot changes nothing. */
export const release = (state: GateState, holder: string, now: number): GateState => ({
  ...state,
  slots: Record.remove(live(state.slots, now), holder),
});
