import { afterEach, describe, expect, it } from "vitest";
import { useShellStore } from "./store";
import { resetShell } from "./storeTestKit";

afterEach(resetShell);

describe("approved panel question reconciliation", () => {
  it("does not send an unresolved panel question through the ordinary card reply", async () => {
    const note = {
      start: 0,
      key: "panel-row:book-17",
      kind: "panel-row",
      excerpt: "The Left Hand of Darkness",
      comment: "",
      line: 1,
      row: { id: "book-17", label: "The Left Hand of Darkness", snapshot: "Paperback; page 42" },
      panelDelivery: { requestId: "question-1", bindingId: "binding-1" },
    };
    useShellStore.setState({
      replyDrafts: { anchor: "Which edition?" },
      replyNotes: { anchor: [note] },
    });
    await useShellStore.getState().sendReply("anchor");
    expect(useShellStore.getState().replyDrafts.anchor).toBe("Which edition?");
    expect(useShellStore.getState().replyNotes.anchor).toEqual([note]);
    expect(useShellStore.getState().replyErrors.anchor).toBeTruthy();
  });
});
