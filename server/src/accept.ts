// Make the change of a point that a maintainer accepted, on the pull request as it is now.

import { join } from "node:path";
import { getLogger } from "@logtape/logtape";
import { reviewComment, Refused } from "./evidence.ts";
import { LeanError } from "./lean.ts";
import { step } from "./progress.ts";
import { acceptPrompt, Change } from "./prompts.ts";
import { opened, withModel } from "./review.ts";
import settings from "./settings.ts";
import { type Edit, type Outcome, recordOf, tame } from "./text.ts";

const logger = getLogger("accept");

/** Files to commit on top of `head`, with their contents in base64. */
export interface Commit {
  head: string;
  files: { path: string; contents: string }[];
}

/** The edits proposed with a comment of ours. They may no longer fit the pull request. */
async function recorded(state: string, comment: string): Promise<Edit[]> {
  const place = recordOf(comment);
  if (!place) return [];
  const record = Bun.file(join(state, "records", `${place.record}.json`));
  if (!(await record.exists())) return [];
  return ((await record.json()) as Outcome).points[place.index]?.edits ?? [];
}

/** The commit that does what the comment proposes, and what the maintainer asks for in `message`. The project builds with it. */
export async function accept(state: string, repo: string, pr: number, id: number, message = ""): Promise<Commit> {
  const comment = await reviewComment(repo, id);
  return opened(state, repo, pr, async ({ head, problem, ask, check }) => {
    if (problem) throw new Refused(problem);
    const attempt = async (edits: Edit[]): Promise<Commit> => {
      step("building with the change");
      const sources = await check({ edits, demonstration: null }, settings.accept.changed_lines);
      const files = [...sources].map(([path, text]) => ({ path, contents: Buffer.from(text).toString("base64") }));
      return { head, files };
    };

    // What was proposed is not enough if more is asked for.
    const edits = message ? [] : await recorded(state, comment.text);
    if (edits.length) {
      try {
        return await attempt(edits);
      } catch (error) {
        if (!(error instanceof LeanError)) throw error;
        logger.warn("what was proposed no longer works", { edits, output: error.message });
      }
    }
    return withModel(async (model) => {
      let failed: { edits: Edit[]; error: string } | null = null;
      for (let i = 0; i <= settings.accept.repairs; i++) {
        step("writing the change");
        const change: Change = await ask(model, await acceptPrompt(comment, message, failed), Change);
        if (!change.edits.length) throw new Refused(tame(change.reason.trim().replace(/\.$/, "")));
        try {
          return await attempt(change.edits);
        } catch (error) {
          if (!(error instanceof LeanError)) throw error;
          logger.warn("rejected", { edits: change.edits, output: error.message });
          failed = { edits: change.edits, error: error.message };
        }
      }
      throw new Refused("no version of it builds");
    });
  });
}
