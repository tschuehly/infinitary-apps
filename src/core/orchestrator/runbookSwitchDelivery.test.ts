import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { Runbooks } from "../runbooks/runbooks";
import { openInMemoryDatabase } from "../storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { SettingsStore } from "../storage/settingsStore";
import { currentRunbookPending, currentRunbookRows } from "./firstmateLane";
import { runbookSwitchRef } from "./runbookSwitchWakes";
import { renderWake } from "./wakes";

// Intent: the approved live-switch plan keeps transitions durable and re-reads current state.
it("keeps replacement and rapid transitions while withholding unreadable state", () => {
  const personal = scratchDir("inf-runbook-transition-");
  for (const id of ["field-notes", "field-copy"]) {
    const dir = join(personal, id);
    mkdirSync(dir);
    writeFileSync(join(dir, "transition.md"), "Handle the field session transition.");
    writeFileSync(join(dir, "on.md"), "Field session is on.");
    writeFileSync(join(dir, "off.md"), "Field session is off.");
    writeFileSync(join(dir, "crew.md"), "Follow the current field session.");
    writeFileSync(
      join(dir, "runbook.json"),
      JSON.stringify({
        id,
        name: id === "field-notes" ? "Field notes" : "Field copy",
        description: "Field session guidance.",
        author: "You",
        version: "1.0.0",
        ...(id === "field-copy" ? { replaces: "field-notes", startsOff: true } : {}),
        crew: { file: "crew.md" },
        liveSwitch: { transition: "transition.md", on: "on.md", off: "off.md" },
      }),
    );
  }
  const db = openInMemoryDatabase();
  try {
    const settings = new SettingsStore(db);
    const inbox = new InboxStore(db);
    const books = new Runbooks(
      join(__dirname, "../../../resources/runbooks"),
      settings,
      () => [],
      personal,
    );
    books.setLiveSwitchWriter({
      record: (events) => {
        for (const transition of events)
          inbox.enqueueWake(
            FIRSTMATE_RECIPIENT,
            {
              facts: { kind: "runbook-switch", audience: "firstmate", transition },
              once: `runbook-switch:${transition.id}`,
            },
            "agent",
            runbookSwitchRef(transition.runbook),
          );
      },
      notify: () => {},
    });
    books.set("field-copy", true);
    books.set("field-copy", false);
    books.set("field-copy", false);
    books.set("field-copy", true);
    const rows = inbox.pending(FIRSTMATE_RECIPIENT, Date.now());
    expect(rows).toHaveLength(4);
    const served = currentRunbookRows(rows, inbox, books);
    expect(served).toHaveLength(4);
    expect(renderWake(served[0]!)).toContain("current state is on");
    expect(renderWake(served[0]!)).toContain("Handle the field session transition.");
    expect(
      renderWake(
        served.find(
          (row) =>
            row.facts?.kind === "runbook-switch" &&
            row.facts.transition.runbook === "field-copy" &&
            row.facts.transition.after,
        )!,
      ),
    ).toContain("This transition is stale");
    db.prepare("UPDATE settings SET value = ? WHERE key = ?").run("{", "runbooks");
    expect(currentRunbookRows(rows, inbox, books)).toEqual([]);
    expect(inbox.pending(FIRSTMATE_RECIPIENT, Date.now())).toHaveLength(4);
    const held = rows[0]?.facts;
    if (!held || held.kind !== "runbook-switch") throw new Error("Missing switch wake");
    for (let n = 0; n < 21; n++)
      inbox.enqueue(FIRSTMATE_RECIPIENT, { facts: held }, `held-${n}`, "agent");
    const other = inbox.enqueue(
      FIRSTMATE_RECIPIENT,
      "A separate operational wake",
      "other",
      "agent",
    );
    expect(currentRunbookPending(inbox, Date.now(), books).map((row) => row.id)).toEqual([other]);
  } finally {
    db.close();
  }
});
