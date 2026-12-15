export const TURN_QUEUE_FULL = "Too many agents are waiting to run.";

export type TurnStartLike = {
  started: boolean;
  runId: string;
  reason?: string;
};

/** Maps a refused start onto the HTTP status chat and the API already use. */
export function turnStartFailure(
  started: TurnStartLike,
): { error: string; status: 400 | 409; runId?: string } | null {
  if (started.started) return null;
  const status = started.reason === "This agent is already running." ? 409 : 400;
  return {
    error: started.reason ?? "The run did not start.",
    status,
    ...(started.runId ? { runId: started.runId } : {}),
  };
}
