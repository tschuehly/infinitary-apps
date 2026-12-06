/**
 * A public opt-in runbook and saved switch for the live-switch journey.
 * @journey-area src/core/runbooks/
 * @journey-area src/core/orchestrator/
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openDatabase } from "../../src/core/storage/db";
import { SettingsStore } from "../../src/core/storage/settingsStore";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";

export function seedLiveRunbook(userDataDir: string): void {
  const dir = join(userDataDir, "fleet/personal/runbooks/field-notes");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "runbook.json"),
    JSON.stringify({
      id: "field-notes",
      name: "Field notes",
      description: "Guidance for a field session.",
      author: "You",
      version: "1.0.0",
      startsOff: true,
      firstmate: "firstmate.md",
      crew: { file: "crew.md" },
      liveSwitch: { transition: "transition.md", on: "on.md", off: "off.md" },
    }),
  );
  writeFileSync(join(dir, "firstmate.md"), "# Field notes\nThe field session is active.");
  writeFileSync(join(dir, "crew.md"), "Follow the current field session.");
  writeFileSync(
    join(dir, "transition.md"),
    "Review the current field session transition without granting permission.",
  );
  writeFileSync(join(dir, "on.md"), "Field session ON: record field notes.");
  writeFileSync(join(dir, "off.md"), "Field session OFF: stop recording field notes.");
  const db = openDatabase(userDataDir);
  try {
    new SettingsStore(db).setRunbookStates({ "field-notes": false });
    const tasks = new TaskService({ db });
    seedTask(tasks, {
      id: "parked-fixture",
      title: "Parked sample work",
      status: "queued",
      startPolicy: "on-request",
    });
  } finally {
    db.close();
  }
}
