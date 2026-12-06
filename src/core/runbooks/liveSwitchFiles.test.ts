import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openInMemoryDatabase } from "../storage/db";
import { InboxStore } from "../storage/inboxStore";
import { SettingsStore } from "../storage/settingsStore";
import { checkRunbookFiles } from "./runbookFiles";
import { Runbooks } from "./runbooks";

// Intent: the approved live-switch plan admits only explicitly declared, safe guidance files.
describe("live switch guidance admission", () => {
  it("accepts a runbook with three plain guidance files and rejects an escaping transition", () => {
    const dir = scratchDir("inf-live-switch-files-");
    const manifest = {
      id: "field-notes",
      name: "Field notes",
      description: "Guidance for a field session.",
      author: "You",
      version: "1.0.0",
      liveSwitch: { transition: "transition.md", on: "on.md", off: "off.md" },
    };
    for (const [file, text] of [
      ["transition.md", "Handle the current field session state."],
      ["on.md", "Field session is on."],
      ["off.md", "Field session is off."],
    ] as const)
      writeFileSync(join(dir, file), text);
    writeFileSync(join(dir, "runbook.json"), JSON.stringify(manifest));
    expect(checkRunbookFiles(dir).liveSwitch).toEqual({
      transition: "transition.md",
      on: "on.md",
      off: "off.md",
    });
    writeFileSync(
      join(dir, "runbook.json"),
      JSON.stringify({
        ...manifest,
        liveSwitch: { ...manifest.liveSwitch, transition: "../outside.md" },
      }),
    );
    expect(() => checkRunbookFiles(dir)).toThrow("stay inside");
  });

  it("reads current selected switch guidance and treats corrupt settings as unavailable", () => {
    const personal = scratchDir("inf-live-switch-state-");
    const dir = join(personal, "field-notes");
    mkdirSync(dir);
    for (const [file, text] of [
      ["transition.md", "Handle the current field session state."],
      ["on.md", "Field session is on."],
      ["off.md", "Field session is off."],
      ["crew.md", "Work according to the current field session."],
    ] as const)
      writeFileSync(join(dir, file), text);
    writeFileSync(
      join(dir, "runbook.json"),
      JSON.stringify({
        id: "field-notes",
        name: "Field notes",
        description: "Field guidance.",
        author: "You",
        version: "1.0.0",
        startsOff: true,
        crew: { file: "crew.md", when: { kind: ["research"] } },
        liveSwitch: { transition: "transition.md", on: "on.md", off: "off.md" },
      }),
    );
    const db = openInMemoryDatabase();
    try {
      const settings = new SettingsStore(db);
      const books = new Runbooks(
        join(__dirname, "../../../resources/runbooks"),
        settings,
        () => [],
        personal,
      );
      const facts = {
        kind: "research",
        place: "project" as const,
        delivery: "direct-pr",
        care: "standard",
        backend: "pi",
      };
      expect(books.liveSwitchCrew(facts)).toMatchObject([
        { state: "ready", enabled: false, off: "Field session is off." },
      ]);
      expect(books.liveSwitchCrew({ ...facts, kind: "implement" })).toEqual([]);
      const inbox = new InboxStore(db);
      const notices: string[] = [];
      books.setLiveSwitchWriter({
        record: (events) => {
          for (const event of events)
            inbox.enqueue("firstmate", JSON.stringify(event), undefined, "agent");
        },
        notify: (events) => notices.push(...events.map((event) => event.runbook)),
      });
      books.set("field-notes", true);
      expect(books.liveSwitchState("field-notes")).toMatchObject({
        state: "ready",
        enabled: true,
        on: "Field session is on.",
      });
      expect(inbox.pending("firstmate", Date.now())).toHaveLength(1);
      expect(notices).toEqual(["field-notes"]);
      books.set("field-notes", true);
      expect(inbox.pending("firstmate", Date.now())).toHaveLength(1);
      expect(notices).toEqual(["field-notes"]);
      books.setLiveSwitchWriter({
        record: () => {
          throw new Error("inbox unavailable");
        },
        notify: () => {
          throw new Error("must not notify");
        },
      });
      expect(() => books.set("field-notes", false)).toThrow("inbox unavailable");
      expect(books.liveSwitchState("field-notes")).toMatchObject({ state: "ready", enabled: true });
      db.prepare("UPDATE settings SET value = ? WHERE key = ?").run("{", "runbooks");
      expect(books.liveSwitchState("field-notes")).toEqual({ state: "unavailable" });
      expect(books.liveSwitchState("missing")).toEqual({ state: "unavailable" });
      chmodSync(personal, 0);
      try {
        expect(books.liveSwitchState("field-notes")).toEqual({ state: "unavailable" });
        expect(books.liveSwitchCrew(facts)).toEqual([{ state: "unavailable" }]);
      } finally {
        chmodSync(personal, 0o700);
      }
    } finally {
      db.close();
    }
  });

  it("rejects guidance inside a runbook panel", () => {
    const dir = scratchDir("inf-live-switch-panel-");
    mkdirSync(join(dir, "status"));
    writeFileSync(join(dir, "status/transition.md"), "Transition guidance.");
    writeFileSync(join(dir, "on.md"), "Field session is on.");
    writeFileSync(join(dir, "off.md"), "Field session is off.");
    writeFileSync(
      join(dir, "runbook.json"),
      JSON.stringify({
        id: "field-notes",
        name: "Field notes",
        description: "Field guidance.",
        author: "You",
        version: "1.0.0",
        panels: ["status"],
        liveSwitch: { transition: "status/transition.md", on: "on.md", off: "off.md" },
      }),
    );
    expect(() => checkRunbookFiles(dir)).toThrow("cannot include a panel");
  });
});
