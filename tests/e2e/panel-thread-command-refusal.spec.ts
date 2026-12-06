import { execFile } from "node:child_process";
import { expect, test } from "@playwright/test";
import { INBOX_WORDS } from "@shared/integrations";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { settingsSection } from "./settings";
import { runFromSearch } from "./windowKeys";

// The approved panel plan leaves the external command unable to invoke viewer-only panel thread operations.
test("refuses an external command request for a panel thread", async () => {
  const linkDir = scratchDir("infinitary-panel-command-");
  const home = await launchApp({
    withMockProvider: true,
    env: { INFINITARY_INBOX_LINK_DIR: linkDir },
  });
  try {
    await runFromSearch(home.app, home.page, "settings.integrations");
    const section = settingsSection(home.page, "integrations").locator("[data-inbox-section]");
    await section.getByRole("switch", { name: INBOX_WORDS.toggle }).click();
    await expect(section).toHaveAttribute("data-inbox-section", "on");
    const door = section.locator("[data-inbox-door]");
    await door.getByRole("button", { name: INBOX_WORDS.link }).click();
    await expect(door.locator('[data-inbox-link="linked"]')).toBeVisible();
    const line = (await door.locator("[data-inbox-line]").textContent()) ?? "";
    if (!line) throw new Error("The disposable command link is missing");
    const result = await new Promise<{ output: string; exitCode: number }>((resolve) => {
      execFile(
        "/bin/sh",
        [
          "-c",
          `${line} api inf:panel-thread:open '{"panel":"reading-list","view":"reader","card":"reader"}'`,
        ],
        { env: { PATH: process.env.PATH ?? "", HOME: home.homeDir } },
        (error, stdout, stderr) =>
          resolve({
            output: stdout + stderr,
            exitCode: error ? Number((error as NodeJS.ErrnoException).code ?? 1) : 0,
          }),
      );
    });
    expect(result.exitCode).not.toBe(0);
    expect(result.output).toContain("answered only in the window");
  } finally {
    await home.close();
  }
});
