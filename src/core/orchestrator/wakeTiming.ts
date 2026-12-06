const MARK = "firstmate-wake-timing";
const MAX_MARKS = 2_048;

type WakeTimingStage = "enqueue" | "drain" | "admit" | "turn";

export function markWakeTiming(stage: WakeTimingStage, rows: readonly number[]): void {
  if (process.env.INFINITARY_WAKE_TIMING !== "1") return;
  if (performance.getEntriesByName(MARK).length >= MAX_MARKS) performance.clearMarks(MARK);
  performance.mark(MARK, { detail: { stage, rows: [...rows] } });
}
