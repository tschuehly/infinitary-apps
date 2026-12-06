import { cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { PanelThreadBindings } from "../../src/core/storage/panelThreadBindings";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";

export const READER_TASK_TITLE = "Answer reading questions";
export const READER_CARD_TITLE = "Reading questions";

/**
 * Prepare the panel against an existing disposable task and card.
 * @journey-area src/core/personal/
 * @journey-area src/core/storage/panelThreadBindings.ts
 */
export function bindPanelToAnchor(
  userDataDir: string,
  anchor: { task: string; card: string; lifecycle: string },
): void {
  const workspace = join(userDataDir, "fleet", "personal");
  mkdirSync(workspace, { recursive: true });
  cpSync(
    join(process.cwd(), "tests", "fixtures", "panel-thread", "reading-list"),
    join(workspace, "reading-list"),
    { recursive: true },
  );
  const db = openDatabase(userDataDir);
  try {
    new PanelThreadBindings(db).prepare({ panel: "reading-list", view: "reader", ...anchor });
  } finally {
    db.close();
  }
}

/**
 * Seed the personal panel and its proposed task thread before launch.
 * @journey-area src/core/personal/
 * @journey-area src/core/storage/panelThreadBindings.ts
 */
export function seedPanelThread(userDataDir: string): void {
  const workspace = join(userDataDir, "fleet", "personal");
  mkdirSync(workspace, { recursive: true });
  cpSync(
    join(process.cwd(), "tests", "fixtures", "panel-thread", "reading-list"),
    join(workspace, "reading-list"),
    { recursive: true },
  );
  const db = openDatabase(userDataDir);
  try {
    seedTask(new TaskService({ db, strict: true }), {
      id: "reader-task",
      title: READER_TASK_TITLE,
      status: "idle",
    });
    new CardStore(db).upsert({
      id: "reader-anchor",
      taskId: "reader-task",
      author: "crewmate",
      title: READER_CARD_TITLE,
      meta: "crewmate",
      body: "Ask about a reading item.",
      priority: 30,
      actions: [],
      status: "ready",
      createdAt: 1000,
      lifecycleId: "opening-1",
      offerId: "offer-1",
    });
    new PanelThreadBindings(db).prepare({
      panel: "reading-list",
      view: "reader",
      task: "reader-task",
      card: "reader-anchor",
      lifecycle: "opening-1",
    });
  } finally {
    db.close();
  }
}
