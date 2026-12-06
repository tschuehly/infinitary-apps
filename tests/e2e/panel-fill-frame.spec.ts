import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { boardCard, boardEntry, boardFrameElement, openBoardButton } from "./taskBoard";

// The approved native panel chat keeps unthreaded fill cards at their full height.
test("the Tasks board frame fills its card without a panel thread", async () => {
  const userDataDir = scratchDir("infinitary-fill-frame-");
  const db = openDatabase(userDataDir);
  try {
    seedTask(new TaskService({ db, strict: true }), {
      id: "reader-task",
      title: "Answer reading questions",
      status: "idle",
    });
  } finally {
    db.close();
  }
  const launched = await launchApp({ userDataDir, withMockProvider: true });
  try {
    await openBoardButton(launched.page).click();
    await expect(boardEntry(launched.page)).toBeVisible();
    const page = boardCard(launched.page).locator("[data-panel-card-page]");
    const frame = boardFrameElement(launched.page);
    await expect(frame).toBeVisible();
    await test.info().attach("tasks-board", {
      body: await launched.page.screenshot(),
      contentType: "image/png",
    });
    const pageSize = await page.boundingBox();
    const frameSize = await frame.boundingBox();
    expect(pageSize).not.toBeNull();
    expect(frameSize).not.toBeNull();
    expect(frameSize!.height).toBeGreaterThan(pageSize!.height - 5);
  } finally {
    await launched.close();
  }
});
