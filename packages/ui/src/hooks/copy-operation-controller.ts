/** The state of one copy button: the latest copy wins, and the feedback clears after a delay. */

export const copyFeedbackDurationMs = 2000;

export type CopyOutcome = "success" | "failure";

type Timer = ReturnType<typeof setTimeout>;

type CopyOperationOptions = {
  readonly announce: (outcome: CopyOutcome) => void;
  readonly write: ((text: string) => Promise<unknown>) | null;
  readonly clear?: () => void;
  readonly schedule?: ((callback: () => void, duration: number) => Timer | string) | null;
  readonly cancelSchedule?: (timer: Timer | string) => void;
  readonly feedbackDurationMs?: number;
};

type CopyOperationController = {
  readonly copy: (text: string) => Promise<CopyOutcome>;
  readonly cancel: () => void;
};

export const createCopyOperationController = ({
  announce,
  write,
  clear = () => undefined,
  schedule = null,
  cancelSchedule = () => undefined,
  feedbackDurationMs = copyFeedbackDurationMs,
}: CopyOperationOptions): CopyOperationController => {
  let latestOperation = 0;
  let scheduledCleanup: Timer | string | null = null;

  const cancelCleanup = (): void => {
    if (scheduledCleanup !== null) {
      cancelSchedule(scheduledCleanup);
      scheduledCleanup = null;
    }
  };

  const finish = (operation: number, outcome: CopyOutcome): CopyOutcome => {
    if (operation !== latestOperation) {
      return outcome;
    }
    announce(outcome);
    if (schedule !== null) {
      scheduledCleanup = schedule(() => {
        scheduledCleanup = null;
        if (operation === latestOperation) {
          clear();
        }
      }, feedbackDurationMs);
    }
    return outcome;
  };

  const copy = (text: string): Promise<CopyOutcome> => {
    cancelCleanup();
    latestOperation += 1;
    const operation = latestOperation;
    const written =
      write === null
        ? Promise.reject(new Error("Clipboard unavailable"))
        : Promise.resolve().then(() => write(text));
    return written.then(
      () => finish(operation, "success"),
      () => finish(operation, "failure"),
    );
  };

  const cancel = (): void => {
    latestOperation += 1;
    cancelCleanup();
  };

  return { copy, cancel };
};
