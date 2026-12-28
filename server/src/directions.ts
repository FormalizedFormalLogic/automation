// Make the change to the directions that an issue asks for, to be proposed as a pull request.

import { join } from "node:path";
import { getLogger } from "@logtape/logtape";
import { copy, issue, Refused } from "./evidence.ts";
import { LeanError, remove } from "./lean.ts";
import { ask } from "./models.ts";
import { step } from "./progress.ts";
import { directionsPrompt, Proposal } from "./prompts.ts";
import { apply, reader, withModel } from "./review.ts";
import settings from "./settings.ts";
import { tame } from "./text.ts";

const logger = getLogger("directions");

/** A pull request to open on top of `head`, with the contents of its files in base64. */
export interface Draft {
  head: string;
  title: string;
  body: string;
  author: string;
  files: { path: string; contents: string }[];
}

/** The worker accepts no other files either. */
const isDirection = (file: string) => /^(AGENTS|README|directions\/[\w/-]+)\.md$/.test(file);

export async function propose(state: string, number: number): Promise<Draft> {
  const { repository, changed_lines, repairs } = settings.directions;
  const job = join(state, "jobs", `${repository}-${number}-${Date.now()}`);
  const workspace = join(job, "workspace");
  try {
    logger.info("{repository}#{number}: preparing", { repository, number });
    step("preparing the projects");
    const { open, evidence } = await issue(`${settings.owner}/${repository}`, number);
    if (!open) throw new Refused("the issue is closed");
    await Bun.write(join(workspace, "issue.json"), JSON.stringify(evidence, null, 1));
    const [head] = await Promise.all([
      copy(repository, join(workspace, "repository")),
      ...settings.siblings.map((name) => copy(name, join(workspace, "siblings", name))),
    ]);
    const read = reader(join(workspace, "repository"));
    const view = { workspace, packages: null, lean: null, timeout: settings.limits.model };
    return await withModel(async (model) => {
      let failed: { proposal: Proposal; error: string } | null = null;
      for (let i = 0; i <= repairs; i++) {
        step("writing the change");
        const proposal: Proposal = await ask(model, directionsPrompt(failed), Proposal, view);
        const { edits, title, description, reason } = proposal;
        if (!edits.length) throw new Refused(tame(reason.trim().replace(/\.$/, "")));
        try {
          if (!/^doc: .{1,95}$/.test(title)) throw new LeanError("the title is not `doc: ` and at most 95 characters");
          const files = [...apply(edits, read, isDirection, changed_lines)].map(([path, text]) => ({
            path,
            contents: Buffer.from(text).toString("base64"),
          }));
          const body = `Closes #${number}\n\n${tame(description.trim())}\n\nWritten by an AI agent.`;
          return { head, title, body, author: model.author, files };
        } catch (error) {
          if (!(error instanceof LeanError)) throw error;
          logger.warn("rejected: {reason}", { reason: error.message, proposal });
          failed = { proposal, error: error.message };
        }
      }
      throw new Refused("no version of the change could be applied");
    });
  } finally {
    await remove(job);
  }
}
