import { expect, test } from "@playwright/test";
import { scratchDir } from "../helpers/scratchDirs";
import { launchClaudeCrew } from "./claudeCrew";
import { CLAUDE_CREW_PROMPT_MARKER } from "./crewScripts";
import { seedLiveRunbook } from "./liveRunbookFixture";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { isTaskRequest, providerMessages } from "./providerRequest";
import { settingRow } from "./settings";
import { focusOn, pressKey, pressWindowKey } from "./windowKeys";

// Intent: the approved live-switch plan serves current on and off guidance without interrupting an active turn.
test("an opt-in runbook reaches existing and fresh crew at safe turns", async () => {
  const userDataDir = scratchDir("inf-live-runbook-");
  seedLiveRunbook(userDataDir);
  const at = await launchClaudeCrew({ userDataDir });
  const existing = `Count sample rivets before switch ${CLAUDE_CREW_PROMPT_MARKER}`;
  const fresh = `Count sample rivets after switch ${CLAUDE_CREW_PROMPT_MARKER}`;
  const afterOff = `Count sample rivets after switch off ${CLAUDE_CREW_PROMPT_MARKER}`;
  const bodies = () => at.mockProvider?.requestBodies() ?? [];
  const requests = (title: string) => bodies().filter((body) => isTaskRequest(body, title));
  const lastUser = (body: string) =>
    providerMessages(body)
      .filter((message) => message.role === "user")
      .at(-1)?.text ?? "";
  const send = async (title: string) => {
    const input = promptInput(at.page);
    await expect(input).toBeEnabled({ timeout: 30000 });
    await input.fill(`${SPAWN_PROMPT_MARKER} ${title}`);
    await input.press("Enter");
    await expect.poll(() => requests(title).length, { timeout: 30000 }).toBeGreaterThan(0);
  };
  const toggle = async (checked: string) => {
    await pressWindowKey(at.app, ",", ["meta"]);
    const tab = at.page.locator('[role="tab"][id$="-tab-runbooks"]');
    await focusOn(tab);
    await pressKey(tab, "Enter");
    const control = settingRow(at.page, "runbook-field-notes").getByRole("switch");
    await focusOn(control);
    await pressKey(control, "Space");
    await expect(control).toHaveAttribute("aria-checked", checked);
    await at.page.keyboard.press("Escape");
  };
  try {
    const parked = async () =>
      (await at.page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
        (task) => task.title === "Parked sample work",
      );
    const beforeParked = await parked();
    expect(beforeParked?.status).toBe("open");
    await send(existing);
    await expect.poll(() => at.mockProvider?.heldRequests() ?? 0, { timeout: 30000 }).toBe(1);
    const before = requests(existing).length;
    await toggle("true");
    expect(requests(existing)).toHaveLength(before);
    await expect
      .poll(
        () =>
          bodies().some((body) =>
            providerMessages(body).some((message) =>
              message.text.includes("Review the current field session transition"),
            ),
          ),
        { timeout: 30000 },
      )
      .toBe(true);
    at.mockProvider?.finishHeldCrew();
    await expect
      .poll(
        () =>
          requests(existing).some((body) =>
            lastUser(body).includes("Field session ON: record field notes."),
          ),
        { timeout: 30000 },
      )
      .toBe(true);
    await send(fresh);
    expect(providerMessages(requests(fresh)[0]!)[0]?.text).toContain(
      "Field session ON: record field notes.",
    );
    await expect.poll(() => at.mockProvider?.heldRequests() ?? 0, { timeout: 30000 }).toBe(2);
    await toggle("false");
    await expect
      .poll(
        () =>
          bodies().some((body) =>
            providerMessages(body).some(
              (message) =>
                message.text.includes("Field notes changed from on to off") &&
                message.text.includes("Review the current field session transition"),
            ),
          ),
        { timeout: 30000 },
      )
      .toBe(true);
    at.mockProvider?.finishHeldCrew();
    for (const title of [existing, fresh])
      await expect
        .poll(
          () =>
            requests(title).some((body) =>
              lastUser(body).includes("Field session OFF: stop recording field notes."),
            ),
          { timeout: 30000 },
        )
        .toBe(true);
    await send(afterOff);
    expect(providerMessages(requests(afterOff)[0] ?? "")[0]?.text).toContain(
      "Field session OFF: stop recording field notes.",
    );
    expect(await parked()).toMatchObject({
      status: beforeParked?.status,
      activity: beforeParked?.activity,
    });
  } finally {
    await at.close();
  }
});
