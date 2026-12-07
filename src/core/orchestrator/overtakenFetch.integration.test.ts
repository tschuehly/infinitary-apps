import { execFileSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import {
  FakeForge,
  insertDirectPrTask,
  insertTask,
  setup,
} from "../../../tests/helpers/prCiHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { TaskService } from "../tasks/taskService";
import { RepoRegistry } from "../workspace/repoRegistry";
import { seedProject } from "../workspace/seedProject";
import { WorkspaceService } from "../workspace/workspaceService";
import { ChangeContext, type ChangeDeliveryOptions } from "./changeContext";

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): five times the slowest case's fastest run, 1.6 s.
vi.setConfig({ testTimeout: 10_000 });

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { stdio: "pipe" })
    .toString()
    .trim();

/**
 * A remote whose `main` moved past what `clone` has fetched, so a refresh downloads. `clone`
 * holds the task's own branch from `start`, and the remote holds it past the newer `main`.
 */
function behind() {
  const root = scratchDir("infinitary-overtaken-fetch-");
  const bare = join(root, "origin.git");
  const author = join(root, "author");
  const clone = join(root, "clone");
  execFileSync("git", ["init", "--bare", "--initial-branch=main", bare], { stdio: "pipe" });
  execFileSync("git", ["clone", bare, author], { stdio: "pipe" });
  const commit = (dir: string, message: string) => {
    git(dir, "config", "user.name", "Test");
    git(dir, "config", "user.email", "test@localhost");
    git(dir, "commit", "--allow-empty", "-m", message);
    return git(dir, "rev-parse", "HEAD");
  };
  const start = commit(author, "chore: start");
  git(author, "push", "origin", "HEAD:refs/heads/main");
  execFileSync("git", ["clone", bare, clone], { stdio: "pipe" });
  git(clone, "checkout", "-b", "fm/task-range");
  commit(clone, "fix: the work");
  commit(author, "chore: move on");
  git(author, "push", "origin", "HEAD:refs/heads/main");
  commit(author, "fix: the work elsewhere");
  git(author, "push", "origin", "HEAD:refs/heads/fm/elsewhere");
  return { root, bare, clone, start };
}

/**
 * Runs `script` while the remote packs a fetch's objects: after that fetch read its tracking
 * ref and before it writes it, where a second fetch lands. Answers how often that happened.
 */
function whilePacking(root: string, script: string): () => number {
  const hook = join(root, "pack-hook.sh");
  const log = join(root, "packed");
  writeFileSync(hook, `#!/bin/sh\necho packed >> '${log}'\n${script}\nexec "$@"\n`);
  chmodSync(hook, 0o755);
  // Git takes this hook from the global settings only.
  const settings = join(root, "gitconfig");
  writeFileSync(settings, `[uploadpack]\n\tpackObjectsHook = ${hook}\n`);
  vi.stubEnv("GIT_CONFIG_GLOBAL", settings);
  return () => readFileSync(log, "utf8").trim().split("\n").length;
}

/** The other fetch: it moves `refs/remotes/origin/main` of `clone` the first time only. */
const anotherFetch = (root: string, clone: string) =>
  `mkdir '${join(root, "once")}' 2>/dev/null && env -u GIT_DIR -u GIT_CONFIG_GLOBAL git -C '${clone}' fetch --quiet origin +refs/heads/main:refs/remotes/origin/main </dev/null >&2`;

// Intent: the task goal, "two concurrent default-branch refreshes in one clone make a kept
// merge fail". Git refuses to move a tracking ref another fetch moved while it downloaded.
describe("a fetch another fetch overtook", () => {
  afterEach(() => vi.unstubAllEnvs());

  const appWorkspace = () => new WorkspaceService(appPathsFor(scratchDir("infinitary-queue-")), {});

  function rangeCheck(bare: string, clone: string, workspace = appWorkspace()) {
    const db = freshDatabase();
    const tasks = new TaskService({ db, strict: true });
    const repos = new RepoRegistry(db, scratchDir("infinitary-overtaken-fleet-"));
    seedProject(db, { id: "repo-meter", name: "meter", path: clone, origin: bare });
    insertTask(tasks, { id: "task01", repoId: "repo-meter", branch: "fm/task-range" });
    const context = new ChangeContext({
      tasks,
      repos,
      workspace,
    } as unknown as ChangeDeliveryOptions);
    const forge = new FakeForge();
    forge.defaultBranch = async () => "main";
    return context.checkRange(tasks.get("task01"), "fm/task-range", forge);
  }

  it("still measures a merge's commits from the default branch", async () => {
    const { root, bare, clone, start } = behind();
    const packed = whilePacking(root, anotherFetch(root, clone));

    await expect(rangeCheck(bare, clone)).resolves.toMatchObject({ rangeBase: start });
    // The refresh downloaded while the other fetch landed.
    expect(packed()).toBe(1);
  });

  it("downloads once for two merges checked at the same time", async () => {
    const { root, bare, clone, start } = behind();
    const packed = whilePacking(root, ":");
    const workspace = appWorkspace();

    const checks = await Promise.all([
      rangeCheck(bare, clone, workspace),
      rangeCheck(bare, clone, workspace),
    ]);
    expect(checks.map((check) => check.rangeBase)).toEqual([start, start]);
    expect(packed()).toBe(1);
  });

  it("still opens a change in another project, fetching in the app's turn", async () => {
    const { root, bare } = behind();
    const there = new FakeForge();
    there.change = null;
    there.defaultBranch = async () => "main";
    const own = new FakeForge();
    const workspace = appWorkspace();
    const turns = vi.spyOn(workspace, "oneFetchAtATime");
    const { tasks, repos, service } = setup({
      workspace,
      forge: own,
      realRange: true,
      forgeFor: (repo) => (repo?.origin?.includes("elsewhere") ? there : own),
    });
    await insertDirectPrTask(tasks, repos);
    const { repo } = await repos.setup({ kind: "init", name: "elsewhere" });
    repos.configure(repo.id, { origin: "https://github.com/octo/elsewhere.git" });
    git(repo.path, "remote", "add", "origin", bare);
    git(
      repo.path,
      "fetch",
      "--quiet",
      "origin",
      `${git(bare, "rev-parse", "main~1")}:refs/remotes/origin/main`,
    );
    const packed = whilePacking(root, anotherFetch(root, repo.path));

    const opened = await service.publication.open("ab12cd34", {
      title: "fix: the work elsewhere",
      body: "why",
      repository: "elsewhere",
      branch: "fm/elsewhere",
    });
    expect(opened).toContain("Opened");
    expect(packed()).toBeGreaterThan(0);
    expect(turns).toHaveBeenCalledWith(repo.path, expect.any(Function));
  });

  it("refuses a fetch that fails by itself, without trying it again", async () => {
    const { root, bare, clone } = behind();
    const packed = whilePacking(root, "exit 1");

    await expect(rangeCheck(bare, clone)).rejects.toThrow(
      "Could not refresh the approved project's default branch from origin.",
    );
    expect(packed()).toBe(1);
  });
});
