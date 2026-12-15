export const TURN_WAIT_MS = 14 * 60 * 1000;

export type WaitClock = {
  now: number;
  queueDeadline: number;
  runDeadline: number | null;
};

export type WaitStep =
  | { action: "poll"; clock: WaitClock }
  | { action: "finish" }
  | { action: "timeout"; error: string };

/** Queue time and run time each get their own budget. The run budget starts when the status becomes running. */
export function nextRunWait(status: string, clock: WaitClock): WaitStep {
  if (status === "queued") {
    if (clock.now >= clock.queueDeadline) {
      return { action: "timeout", error: "The run is still waiting." };
    }
    return { action: "poll", clock };
  }
  if (status !== "running") return { action: "finish" };
  const runDeadline = clock.runDeadline ?? clock.now + TURN_WAIT_MS;
  if (clock.now >= runDeadline) return { action: "timeout", error: "The run is still going." };
  return { action: "poll", clock: { ...clock, runDeadline } };
}
