import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import type { Scenario } from "./mockProvider";
import { panelHeaderButton, shownPanelCard, shownPanelCardBody } from "./panelCards";
import { seedPanelThread } from "./panelThreadFixture";
import { answering } from "./providerRequest";
import { readSavedData } from "./savedData";

function tree(path: string): string {
  const hash = createHash("sha256");
  for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    hash.update(entry.name);
    hash.update(
      entry.isDirectory() ? tree(join(path, entry.name)) : readFileSync(join(path, entry.name)),
    );
  }
  return hash.digest("hex");
}

const answerQuestion: Scenario =
  () =>
  ({ isFirstmate, wantsStream, hasToolResults, latestUserTail }) => {
    if (
      !isFirstmate &&
      wantsStream &&
      !hasToolResults &&
      latestUserTail.includes("Which edition is this?")
    ) {
      return {
        calls: [
          {
            name: "reply",
            args: {
              card_id: "reader-anchor",
              text: "It is the paperback edition.",
              ...answering(latestUserTail),
            },
          },
          {
            name: "report",
            args: {
              text: "Ready for the next reading question.",
              summary: "The reading answer is ready.",
              waiting_for_panel_message: { panel: "reading-list", view: "reader" },
            },
          },
        ],
      };
    }
    return undefined;
  };

// The approved panel plan does not persist row comments in the panel or expose row snapshots in the feed.
test("keeps row context out of panel files and the activity feed", async () => {
  const userDataDir = scratchDir("infinitary-panel-privacy-");
  seedPanelThread(userDataDir);
  const panelDir = join(userDataDir, "fleet", "personal", "reading-list");
  const before = tree(panelDir);
  const home = await launchApp({
    userDataDir,
    withMockProvider: true,
    scenarios: [answerQuestion],
  });
  try {
    await panelHeaderButton(home.page, "reading-list", "open").click();
    const panel = shownPanelCard(home.page, "reading-list", "reader");
    await panel.getByRole("button", { name: "Connect", exact: true }).click();
    const frame = shownPanelCardBody(home.page, "reading-list", "reader");
    const row = frame.getByRole("button", { name: "Ask about The Left Hand of Darkness" });
    if (!(await row.isVisible()))
      await panel.getByRole("button", { name: "Reading", exact: true }).click();
    // e2e-frame-actions: native -- annotation requires genuine user activation in the focused frame.
    await row.click();
    await panel
      .locator('[data-card-reply="reader-anchor"] textarea')
      .fill("Which edition is this?");
    await panel.getByRole("button", { name: "Send 1 note" }).click();
    await expect
      .poll(
        async () =>
          (
            await home.page.evaluate(() => window.infinitary.cards.thread("reader-anchor"))
          ).messages.filter((message) => message.text === "Which edition is this?").length,
      )
      .toBe(1);
    await expect(panel.getByText("It is the paperback edition.")).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(
        async () =>
          JSON.stringify(
            await home.page.evaluate(() => window.infinitary.tasks.detail("reader-task")),
          ),
        { timeout: 30_000 },
      )
      .toContain("Ready for the next reading question.");
    const panelWait = () =>
      readSavedData(userDataDir, (db) => {
        const row = db
          .prepare("SELECT turn_json FROM task_execution WHERE task_id = ?")
          .get("reader-task") as { turn_json: string | null } | undefined;
        return row?.turn_json ? JSON.parse(row.turn_json).panelMessageWait : undefined;
      });
    await expect
      .poll(panelWait, { timeout: 30_000 })
      .toMatchObject({ panel: "reading-list", view: "reader", card: "reader-anchor" });
    const provider = home.mockProvider;
    if (!provider) throw new Error("Mock provider is unavailable");
    const requestsBefore = provider.requests();
    await new Promise((resolve) => setTimeout(resolve, 10_000));
    expect(provider.requests()).toBe(requestsBefore);
    expect(panelWait()).toMatchObject({
      panel: "reading-list",
      view: "reader",
      card: "reader-anchor",
    });
    const feed = await home.page.evaluate(() => window.infinitary.feed.recent());
    expect(JSON.stringify(feed)).not.toContain("Paperback; page 42");
    for (const log of ["main.stdout.log", "main.stderr.log"]) {
      expect(readFileSync(join(home.diagnosticsDir, log), "utf8")).not.toContain(
        "Paperback; page 42",
      );
    }
    expect(tree(panelDir)).toBe(before);
  } finally {
    await home.close();
  }
});
