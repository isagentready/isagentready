/**
 * The gate of a runner that answers each call one time (the tool and the audit runner). One work
 * item runs at a time, and a second call gets none at once.
 *
 * The hook after the work sends the function counts and the CPU profile to Fallow Cloud. No caller
 * waits for that send: the gate starts it in the background, and the answer leaves meanwhile. The
 * next work waits for the send, so a CPU profile holds one work item.
 */
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";

export interface WorkHooks {
  /** Runs before an accepted work item starts. */
  readonly onWorkStart?: Effect.Effect<void> | undefined;
  /** Runs before `onWorkFinish` when an accepted work item dies with a defect. */
  readonly onWorkError?: ((defect: unknown) => Effect.Effect<void>) | undefined;
  /** Starts after an accepted work item completes or exits. The answer does not wait for it. */
  readonly onWorkFinish?: Effect.Effect<void> | undefined;
}

interface WorkGate {
  /** Runs one work item. `None`: another item runs. */
  readonly run: <A>(work: Effect.Effect<A>) => Effect.Effect<Option.Option<A>>;
  /** Waits for the end of the hook after the last work item. */
  readonly settled: Effect.Effect<void>;
}

export const makeWorkGate = ({
  onWorkStart = Effect.void,
  onWorkError,
  onWorkFinish = Effect.void,
}: WorkHooks): Effect.Effect<WorkGate> =>
  Effect.map(Semaphore.make(1), (permit) => {
    let sending: Fiber.Fiber<void> | undefined;
    const settled = Effect.suspend(() =>
      sending === undefined ? Effect.void : Effect.asVoid(Fiber.await(sending)),
    );
    const send = Effect.map(Effect.forkDetach(onWorkFinish), (fiber) => {
      sending = fiber;
    });
    return {
      run: (work) =>
        permit.withPermitsIfAvailable(1)(
          Effect.andThen(
            settled,
            onWorkStart.pipe(
              Effect.andThen(work),
              Effect.tapDefect((defect) =>
                onWorkError === undefined ? Effect.void : onWorkError(defect),
              ),
              Effect.ensuring(send),
            ),
          ),
        ),
      settled,
    };
  });
