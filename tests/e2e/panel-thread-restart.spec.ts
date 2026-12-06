import { expect, test } from "@playwright/test";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import {
  panelCardChrome,
  panelHeaderButton,
  shownPanelCard,
  shownPanelCardBody,
} from "./panelCards";
import { seedPanelThread } from "./panelThreadFixture";
import { minimizeForLegacyView } from "./stack";

// The approved panel plan keeps the native thread available across a restart and theme changes.
test("restores a connected panel thread after a restart in both themes", async () => {
  const userDataDir = scratchDir("infinitary-panel-thread-restart-");
  seedPanelThread(userDataDir);
  let home = await launchApp({ userDataDir, withMockProvider: true });
  try {
    await resizeWindow(home.app, home.page, { width: 1600, height: 900 });
    await panelHeaderButton(home.page, "reading-list", "open").click();
    let panel = shownPanelCard(home.page, "reading-list", "reader");
    await panel.getByRole("button", { name: "Connect", exact: true }).click();
    let frame = shownPanelCardBody(home.page, "reading-list", "reader");
    const firstRow = frame.getByRole("button", { name: "Ask about The Left Hand of Darkness" });
    if (!(await firstRow.isVisible()))
      await panel.getByRole("button", { name: "Reading", exact: true }).click();
    // e2e-frame-actions: native -- annotation requires genuine user activation in the focused frame.
    await firstRow.click();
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
    await panelCardChrome(home.page).hide.click();
    await minimizeForLegacyView(home.page, "Reading questions");
    await panelHeaderButton(home.page, "reading-list", "open").click();
    panel = shownPanelCard(home.page, "reading-list", "reader");
    await panel.getByRole("button", { name: "Thread", exact: true }).click();
    await expect(
      panel.locator("[data-panel-thread-conversation]").getByText("Which edition is this?"),
    ).toBeVisible();
    await home.close();
    home = await launchApp({ userDataDir, withMockProvider: true });
    await resizeWindow(home.app, home.page, { width: 1600, height: 900 });
    await panelHeaderButton(home.page, "reading-list", "open").click();
    panel = shownPanelCard(home.page, "reading-list", "reader");
    await panel.getByRole("button", { name: "Thread", exact: true }).click();
    await expect(
      panel.locator("[data-panel-thread-conversation]").getByText("Which edition is this?"),
    ).toBeVisible();
    for (const theme of ["light", "dark"] as const) {
      await home.page.evaluate(
        (value) => window.infinitary.settings.setAppearance({ theme: value }),
        theme,
      );
      await expect
        .poll(() =>
          home.page.evaluate(async () => (await window.infinitary.settings.getAppearance()).theme),
        )
        .toBe(theme);
      frame = shownPanelCardBody(home.page, "reading-list", "reader");
      await expect(
        frame.getByRole("button", { name: "Ask about The Left Hand of Darkness" }),
      ).toBeVisible();
      await expect(
        panel.locator("[data-panel-thread-conversation]").getByText("Which edition is this?"),
      ).toBeVisible();
    }
  } finally {
    await home.close();
  }
});
