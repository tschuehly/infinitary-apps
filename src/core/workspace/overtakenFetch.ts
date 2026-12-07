import { resolveCommit } from "./changeReading";

/** A fetch overtaken by another fetch of the same ref runs again, this many times in all. */
const FETCH_ATTEMPTS = 3;

/**
 * Runs a `fetch` that writes `tracking`. Git reads that ref before it downloads and refuses to
 * move it when another fetch moved it meanwhile: the app's own, or a crewmate's `git fetch` in
 * a worktree that shares these refs. A fetch that failed with the ref moved therefore runs
 * again, up to `FETCH_ATTEMPTS` in all. A failure that left the ref where it was is the
 * fetch's own and throws at once.
 */
export async function fetchAgainIfOvertaken(
  repo: string,
  tracking: string,
  fetch: () => Promise<unknown>,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const before = await resolveCommit(repo, tracking);
    try {
      await fetch();
      return;
    } catch (caught) {
      const moved = (await resolveCommit(repo, tracking)) !== before;
      if (!moved || attempt >= FETCH_ATTEMPTS) throw caught;
    }
  }
}
