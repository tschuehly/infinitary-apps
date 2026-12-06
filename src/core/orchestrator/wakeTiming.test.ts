import { afterEach, describe, expect, it, vi } from "vitest";
import { markWakeTiming } from "./wakeTiming";

const markName = "firstmate-wake-timing";

afterEach(() => {
  performance.clearMarks(markName);
  vi.unstubAllEnvs();
});

describe("first-mate wake timing diagnostic", () => {
  it("stays off by default and records only bounded timing facts when enabled", () => {
    vi.stubEnv("INFINITARY_WAKE_TIMING", "");
    markWakeTiming("enqueue", [42]);
    expect(performance.getEntriesByName(markName)).toHaveLength(0);
    vi.stubEnv("INFINITARY_WAKE_TIMING", "1");
    markWakeTiming("turn", [42, 43]);
    const marks = performance.getEntriesByName(markName) as PerformanceMark[];
    expect(marks).toHaveLength(1);
    expect(marks[0]?.detail).toEqual({ stage: "turn", rows: [42, 43] });
    for (let i = 0; i < 2_048; i++) markWakeTiming("drain", [42]);
    expect(performance.getEntriesByName(markName)).toHaveLength(1);
  });
});
