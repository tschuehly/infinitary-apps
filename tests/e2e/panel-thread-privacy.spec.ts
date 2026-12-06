import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { panelHeaderButton, shownPanelCard, shownPanelCardBody } from "./panelCards";
import { seedPanelThread } from "./panelThreadFixture";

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

// The approved panel plan does not persist row comments in the panel or expose row snapshots in the feed.
test("keeps row context out of panel files and the activity feed", async () => {
  const userDataDir = scratchDir("infinitary-panel-privacy-");
  seedPanelThread(userDataDir);
  const panelDir = join(userDataDir, "fleet", "personal", "reading-list");
  const before = tree(panelDir);
  const home = await launchApp({ userDataDir, withMockProvider: true });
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
          (await home.page.evaluate(() => window.infinitary.cards.thread("reader-anchor"))).messages
            .length,
      )
      .toBe(1);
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
