import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { idleTurn, type ReportSortFacts, sortReport } from "./reportSort";

const waiting: ReportSortFacts = {
  threadAwaitingAuthor: false,
  decisionCardOpen: false,
  captainGateOwed: false,
  filedFollowups: false,
  jobsRunning: false,
  deliverable: false,
  pendingSettle: false,
  timedWait: false,
  checksWatched: false,
  accountHeld: false,
  waitsOnUnstarted: false,
  workObservable: true,
  panelMessageWait: true,
};

describe("approved personal panel question-handler wait", () => {
  it("keeps the typed anchor on the task only until its next turn", () => {
    const db = openInMemoryDatabase();
    try {
      const tasks = new TaskService({ db, strict: true });
      seedTask(tasks, { id: "reader-task", title: "Answer reading questions", status: "idle" });
      const wait = {
        panel: "reading-list",
        view: "reader",
        card: "reader-anchor",
        lifecycle: "opening-1",
      };
      tasks.turns.recordReport("reader-task", {
        text: "Waiting for a reading question.",
        declared: { panelMessageWait: wait },
      });
      expect(tasks.get("reader-task")?.delivery?.panelMessageWait).toMatchObject(wait);
      expect(tasks.turns.clearDeclaration("reader-task")).toBe(true);
      expect(tasks.get("reader-task")?.delivery?.panelMessageWait).toBeUndefined();
    } finally {
      db.close();
    }
  });

  it("keeps an explicit live message wait quiet until a question or another owner needs a turn", () => {
    expect(sortReport(waiting)).toMatchObject({ rule: "panel-message-wait", wake: false });
    expect(idleTurn(waiting)).toBe("moving");
    expect(sortReport({ ...waiting, threadAwaitingAuthor: true }).rule).toBe("thread-unanswered");
    expect(idleTurn({ ...waiting, threadAwaitingAuthor: true })).toBe("thread");
    expect(sortReport({ ...waiting, needsFirstmate: true }).rule).toBe("needs-firstmate");
    expect(sortReport({ ...waiting, captainGateOwed: true }).rule).toBe("captain-gate");
    expect(sortReport({ ...waiting, panelMessageWait: false }).rule).toBe("stopped");
    expect(idleTurn({ ...waiting, panelMessageWait: false })).toBe("nobody");
  });
});
