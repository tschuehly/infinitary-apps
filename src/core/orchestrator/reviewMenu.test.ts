import { describe, expect, it, vi } from "vitest";
import type { Forge, ForgeChange, ForgePull } from "../forge";
import type { ReviewerAccess } from "../forge/forge";
import type { ChangeChecks } from "./changeChecks";
import type { ChangeContext } from "./changeContext";
import { ReviewMenu } from "./reviewMenu";

// Intent: the captain's "dropdown ... suggest who is most likely to be fitting"
// (INA-86 part 1): the host keeps only people who may approve, never the
// author, and its last item marks a draft ready once, then asks the picks.

const change: ForgeChange = {
  number: 42,
  url: "https://github.com/acme/web/pull/42",
  headSha: "a".repeat(40),
  draft: true,
} as ForgeChange;

const openPull = (extra: Partial<ForgePull> = {}): ForgePull =>
  ({
    number: 42,
    state: "open",
    merged: false,
    headSha: change.headSha,
    base: "main",
    branch: "inf/fix-login",
    title: "fix(login): keep the session",
    author: "alice",
    readiness: "draft",
    ...extra,
  }) as ForgePull;

function setup(
  access: Record<string, ReviewerAccess>,
  first = openPull(),
  draft = true,
  capable = true,
) {
  const calls: string[] = [];
  let pull = first;
  const forge = {
    place: "GitHub",
    label: () => "#42",
    changeFor: async () => ({ ...change, draft }),
    pull: async () => pull,
    reviewerAccess: async (logins: string[]) =>
      Object.fromEntries(logins.map((login) => [login, access[login] ?? "unknown"])),
    markReady: async (_c: ForgeChange, beforeSend: () => void) => {
      beforeSend();
      calls.push("ready");
    },
    requestReviewers: async (_c: ForgeChange, logins: string[], beforeSend: () => void) => {
      beforeSend();
      calls.push(`ask ${logins.join(",")}`);
      pull = { ...pull, requested: [...(pull.requested ?? []), ...logins] };
      return pull.requested ?? [];
    },
  } as unknown as Forge;
  if (!capable) Object.assign(forge, { requestReviewers: undefined, reviewerAccess: undefined });
  let record: Record<string, unknown> = { delivery: { prNumber: 42 } };
  const tasks = {
    get: () => record,
    note: vi.fn(),
    delivery: {
      recordChangeEvidence: (_id: string, patch: Record<string, unknown>) => {
        record = { delivery: { ...(record.delivery as object), ...patch } };
      },
    },
  };
  const context = {
    options: { tasks },
    locate: () => ({ forge, branch: "inf/fix-login" }),
    now: () => 1,
  } as unknown as ChangeContext;
  const checks = { observeReview: vi.fn() } as unknown as ChangeChecks;
  return { menu: new ReviewMenu(context, checks), calls, tasks, checks };
}

describe("ReviewMenu", () => {
  it("keeps only people who may approve and never the pull request's author", async () => {
    const { menu } = setup({ bob: "able", carol: "cannot", alice: "able" });
    const { kept, told } = await menu.suggest("t", [
      { login: "alice", why: "wrote the login code" },
      { login: "bob", why: "owns sessions" },
      { login: "carol", why: "knows the API" },
    ]);
    expect(kept.map((entry) => entry.login)).toEqual(["bob"]);
    expect(told.join(" ")).toContain("@alice opened this pull request");
    expect(told.join(" ")).toContain("@carol cannot approve");
  });

  it("marks the draft ready once, then asks only the people not yet asked", async () => {
    const { menu, calls, checks } = setup(
      { bob: "able", dave: "able" },
      openPull({ requested: ["dave"] }),
    );
    const result = await menu.request("t", 42, ["bob", "dave"]);
    expect(calls).toEqual(["ready", "ask bob"]);
    expect(result.requested).toEqual(["bob"]);
    expect(checks.observeReview).toHaveBeenCalledOnce();
  });

  it("refuses a typed handle that cannot approve and sends nothing on a ready pull request", async () => {
    const { menu, calls } = setup({ eve: "cannot" }, openPull({ readiness: "clean" }), false);
    const result = await menu.request("t", 42, ["eve"]);
    expect(calls).toEqual([]);
    expect(result.requested).toEqual([]);
    expect(result.refusal).toContain("@eve");
  });

  it("sends nothing, not even the ready step, when no pick can be asked", async () => {
    const { menu, calls, tasks } = setup({ eve: "cannot" }, openPull({ requested: ["dave"] }));
    const result = await menu.request("t", 42, ["eve", "dave", "alice"]);
    expect(calls).toEqual([]);
    expect(result.requested).toEqual([]);
    expect(result.refusal).toContain("@eve");
    expect(tasks.note).not.toHaveBeenCalled();
  });

  it("sends nothing when the card stopped being the offer before the write", async () => {
    const { menu, calls } = setup({ bob: "able" });
    const result = await menu.request("t", 42, ["bob"], () => false);
    expect(calls).toEqual([]);
    expect(result.refusal).toContain("behind its pull request");
  });

  // The captain: "not only draft but normal pull request as well" - a non-draft pull request only asks, with no ready step.
  it("asks the picks on a normal non-draft pull request with no ready step, reporting only those the host lists as asked", async () => {
    const { menu, calls } = setup(
      { bob: "able" },
      openPull({ requested: ["dave"], readiness: "clean" }),
      false,
    );
    const result = await menu.request("t", 42, ["bob"]);
    expect(calls).toEqual(["ask bob"]);
    expect(result.requested).toEqual(["bob"]);
  });

  it("lists people already asked on a ready pull request, ticked, whatever its merge gate says", async () => {
    const { menu } = setup({}, openPull({ requested: ["dave"], readiness: "clean" }), false);
    const view = await menu.view("t", 42);
    expect(view.items).toEqual([{ login: "dave", asked: true }]);
  });

  it("offers the menu for the task's own open pull request on a host that can ask", () => {
    const { menu } = setup({});
    const [own] = menu.actions("t", { kind: "merge", after: "close" }, "merge-pr");
    expect(own?.effect).toEqual({ kind: "host", op: "request-review", arg: "42" });
    expect(own?.menu).toBe("review");
    expect(menu.actions("t", { kind: "merge", after: "close", review: "r1" }, "merge-pr")).toEqual(
      [],
    );
    expect(menu.actions("t", { kind: "merge", after: "close" }, "local")).toEqual([]);
  });

  it("offers no menu on a host whose forge cannot ask or check reviewers yet", () => {
    const { menu } = setup({}, openPull(), true, false);
    expect(menu.actions("t", { kind: "merge", after: "close" }, "merge-pr")).toEqual([]);
  });
});
