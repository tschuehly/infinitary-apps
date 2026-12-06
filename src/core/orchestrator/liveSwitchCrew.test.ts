import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { Runbooks } from "../runbooks/runbooks";
import { openInMemoryDatabase } from "../storage/db";
import { SettingsStore } from "../storage/settingsStore";

fakeCrewTimersEachTest();

// Intent: the approved live-switch plan resupplies current state after a fold and restart.
it("keeps an unread change through a fold and serves current state on reopen", async () => {
  const personal = scratchDir("inf-live-crew-");
  const dir = join(personal, "field-notes");
  mkdirSync(dir);
  for (const [file, text] of [
    ["transition.md", "Handle field session transitions."],
    ["on.md", "Field session ON: record field notes."],
    ["off.md", "Field session OFF: stop recording field notes."],
    ["crew.md", "Follow the current field session."],
  ] as const)
    writeFileSync(join(dir, file), text);
  writeFileSync(
    join(dir, "runbook.json"),
    JSON.stringify({
      id: "field-notes",
      name: "Field notes",
      description: "Field session guidance.",
      author: "You",
      version: "1.0.0",
      startsOff: true,
      crew: { file: "crew.md" },
      liveSwitch: { transition: "transition.md", on: "on.md", off: "off.md" },
    }),
  );
  const db = openInMemoryDatabase();
  const books = new Runbooks(
    join(__dirname, "../../../resources/runbooks"),
    new SettingsStore(db),
    () => [],
    personal,
  );
  const saved = join(scratchDir("inf-live-session-"), "session.jsonl");
  writeFileSync(saved, "");
  const crew = fakeCrewmate({ resume: { backend: "pi", sessionFile: saved } });
  const h = setup(crew, { runbooks: books });
  let targets: string[] = [];
  books.setLiveSwitchWriter({
    record: (events) => {
      targets = h.supervisor.recordRunbookSwitches(events);
    },
    notify: () => {
      for (const id of targets) void h.supervisor.watch.sweepTaskLane(id, Date.now());
    },
  });
  try {
    const { taskId } = await h.supervisor.intake.commission({
      title: "Count field equipment",
      intent: intentOf("Count field equipment."),
    });
    await tick();
    expect(crew.promptCalls[0]).toContain("Field session OFF: stop recording field notes.");
    crew.emit({ type: "request_started" });
    books.set("field-notes", true);
    expect(crew.steers.some((steer) => steer.text.includes("Field session ON"))).toBe(false);
    crew.emit({ type: "context_compacted" });
    crew.finishPrompt();
    await tick();
    expect(crew.promptCalls.at(-1)).toContain("Field session ON: record field notes.");
    crew.emit({ type: "request_started" });
    books.set("field-notes", false);
    crew.finishPrompt();
    await tick();
    expect(crew.promptCalls.at(-1)).toContain("Field session OFF: stop recording field notes.");
    crew.emit({ type: "request_started" });
    crew.finishPrompt();
    await tick();
    await h.supervisor.steer.steerCrewmate(taskId, "Check the equipment count.");
    await tick();
    expect(crew.promptCalls.at(-1)).not.toContain("Field session OFF: stop recording field notes.");
    books.set("field-notes", true);
    books.set("field-notes", false);
    crew.finishPrompt();
    await tick();
    expect(crew.promptCalls.at(-1)).toContain("Field session OFF: stop recording field notes.");
    crew.emit({ type: "request_started" });
    crew.finishPrompt();
    await tick();
    h.supervisor.placedReopened(taskId);
    await h.supervisor.steer.steerCrewmate(taskId, "Check the count after reconnecting.");
    await tick();
    expect(crew.promptCalls.at(-1)).toContain("Field session OFF: stop recording field notes.");
    crew.emit({ type: "context_compacted" });
    crew.finishPrompt();
    await tick();
    await h.supervisor.steer.steerCrewmate(taskId, "Report the equipment count.");
    await tick();
    expect(crew.promptCalls.at(-1)).toContain("Field session OFF: stop recording field notes.");
    crew.finishPrompt();
    await tick();
    await h.supervisor.disposeAll();
    const resumed = fakeCrewmate({ resume: { backend: "pi", sessionFile: saved } });
    const fresh = reboot(
      h,
      vi.fn(async () => resumed),
      { runbooks: books },
    );
    await fresh.steer.steerCrewmate(taskId, "Continue the equipment count.");
    await tick();
    expect(resumed.promptCalls.at(-1)).toContain("Field session OFF: stop recording field notes.");
    await fresh.disposeAll();
  } finally {
    await h.supervisor.disposeAll();
    db.close();
  }
});
