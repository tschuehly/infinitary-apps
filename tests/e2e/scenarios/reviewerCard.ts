import type { ScriptedCall } from "../../helpers/scriptedCalls";
import { browserShellMessages } from "../browserScript";
import type { Scenario } from "../mockProvider";
import { calledTool, providerMessages, toolCallCount } from "../providerRequest";
import { mockStory } from "./changeStory";

/** A crewmate that shows its merge card with ranked reviewers (the Request review menu's suggestions). */
export const REVIEWER_CARD_MARKER = "show the meter fix with reviewers";
export const REVIEWER_CARD_TITLE = "fix: the meter reads on time";

export const REVIEWERS = [
  { login: "bob", why: "Changed src/meter.ts most recently" },
  { login: "octo-crew", why: "Wrote this change" },
  { login: "carol", why: "Reviewed the last meter change" },
  { login: "dave", why: "Owns the meter tests" },
];

/** The crewmate's report when show_merge_card told it who was left out of the menu, and why. */
export const REVIEWER_NOTES_SEEN = "The merge card named who it left out.";
const DROPPED_NOTES = [
  "@octo-crew opened this pull request",
  "@carol cannot approve pull requests",
];

export function reviewerCard(): Scenario {
  const local = false;
  return () =>
    ({ body, isFirstmate, wantsStream }) => {
      if (isFirstmate || !wantsStream || !body.includes(REVIEWER_CARD_MARKER)) return undefined;
      const messages = providerMessages(body);
      if (calledTool(body, "report") || browserShellMessages(messages).pending)
        return { text: "Waiting for the recorded work." };
      if (!calledTool(body, "bash"))
        return {
          calls: [
            {
              name: "bash",
              args: {
                background: true,
                command: `printf 'reads on time\\n' > meter.txt && git add meter.txt && git commit -m '${REVIEWER_CARD_TITLE}'${local ? "" : " && git push origin HEAD"} && git rev-parse main HEAD`,
              },
            },
          ],
        };
      const reading = messages
        .map((message) => message.text)
        .find((text) => /[0-9a-f]{40}\n[0-9a-f]{40}/.test(text));
      if (!reading) return { text: "Waiting for the committed change." };
      // INF-3717 piece 2: one call prepares the story, publishes it where
      // the branch is pushed and shows the merge card, or names the one
      // thing missing; called again, it repeats nothing.
      if (/Showed the merge card from story revision \d/.test(body))
        return {
          calls: [
            {
              name: "report",
              args: {
                text: DROPPED_NOTES.every((note) => body.includes(note))
                  ? REVIEWER_NOTES_SEEN
                  : "The merge card did not say who it left out.",
              },
            },
          ],
        };
      const shows = toolCallCount(body, "show_merge_card");
      if (shows === 0)
        return {
          calls: [
            {
              name: "show_merge_card",
              args: {
                id: "merge-meter",
                story: mockStory(REVIEWER_CARD_TITLE, reading),
                reviewers: REVIEWERS,
              },
            },
          ],
        };
      if (shows >= 3) return { text: "The merge card is still missing a step." };
      // A step not yet true, such as the checks: read them, then call again.
      const again: ScriptedCall[] = [
        { name: "check_change", args: {} },
        { name: "show_merge_card", args: { id: "merge-meter" } },
      ];
      return { calls: again };
    };
}
