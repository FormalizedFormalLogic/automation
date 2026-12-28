// A project while a model changes it, over and over, until it passes what CI checks.

import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join, normalize } from "node:path";
import { getLogger } from "@logtape/logtape";
import { Refused } from "./evidence.ts";
import { LeanError, type Project } from "./lean.ts";
import { ask, type Model } from "./models.ts";
import { clock, step } from "./progress.ts";
import { Repair } from "./prompts.ts";
import { apply, reader } from "./review.ts";
import settings from "./settings.ts";
import { tame } from "./text.ts";

const logger = getLogger("workbench");

/** What the model is told about its last answer, if that could not be applied. */
export type Failed = { proposal: Repair; error: string } | null;

export class Workbench {
  /** The new text of each file changed so far. */
  readonly files = new Map<string, string>();
  readonly deleted = new Set<string>();
  private readonly created = new Set<string>();
  private readonly tree: string;
  private readonly changes: string;
  private readonly project: Project;
  private readonly workspace: string;
  private readonly allowed: (file: string) => boolean;
  private readonly problem: () => string | null;
  private steps = 0;

  /** The project is checked out as it is in `head/` of the workspace. A `problem` is one that building may not show. */
  constructor(project: Project, job: string, workspace: string, allowed: (file: string) => boolean, problem: () => string | null = () => null) {
    this.project = project;
    this.workspace = workspace;
    this.tree = join(workspace, "head");
    this.changes = join(job, "changes");
    this.allowed = allowed;
    this.problem = problem;
  }

  /** The files deleted that were there at the start. */
  get gone(): string[] {
    return [...this.deleted].filter((file) => !this.created.has(file));
  }

  /** Returns whether the project passes as it is now. */
  async audit(): Promise<boolean> {
    let output = this.problem() ?? "";
    try {
      if (output) return false;
      step("building the project");
      await this.project.audit(this.changes, [...this.deleted]);
      return true;
    } catch (error) {
      if (!(error instanceof LeanError)) throw error;
      output = error.output || error.message;
      logger.warn("it does not build: {errors} errors", { errors: output.match(/^error: .*/gm)?.length ?? 0 });
      return false;
    } finally {
      await Bun.write(join(this.workspace, "build.log"), `${output}\n`);
    }
  }

  /** Ask until the project passes, and return the answer that did it. The `deadline` is one of `clock`. `builds` is whether it passes already. The dashboard shows `doing`. */
  async work(model: Model, doing: string, prompt: (builds: boolean, failed: Failed) => string, rounds: number, deadline: number, builds = false): Promise<Repair> {
    let failed: Failed = null;
    for (let i = 0; i < rounds && clock() < deadline; i++) {
      step(`${doing}, round ${i + 1} of at most ${rounds}`);
      const proposal: Repair = await this.project.explore(`explore-${++this.steps}`, (lean) =>
        ask(model, prompt(builds, failed), Repair, {
          workspace: this.workspace,
          packages: join(this.project.path, ".lake/packages"),
          lean,
          timeout: settings.repair.model,
        }),
      );
      if (!proposal.edits.length && !proposal.created.length && !proposal.deleted.length) {
        throw new Refused(tame(proposal.reason.trim().replace(/\.$/, "")));
      }
      try {
        await this.change(proposal);
        failed = null;
      } catch (error) {
        if (!(error instanceof LeanError)) throw error;
        logger.warn("not applied: {reason}", { reason: error.message, proposal });
        failed = { proposal, error: error.message };
        continue;
      }
      builds = await this.audit();
      if (builds) return proposal;
    }
    throw new Refused("no version of the repair builds");
  }

  /** All or nothing. Throws `LeanError` if it cannot be done. */
  private async change(proposal: Repair): Promise<void> {
    const read = reader(this.tree);
    for (const file of [...proposal.created.map((one) => one.file), ...proposal.deleted]) {
      if (!this.allowed(file) || normalize(file) !== file) throw new LeanError(`${file} is not a file that may be changed`);
    }
    const texts = apply(proposal.edits, read, this.allowed, settings.repair.changed_lines);
    for (const { file, contents } of proposal.created) {
      if (existsSync(join(this.tree, file))) throw new LeanError(`${file} exists already: use edits`);
      texts.set(file, contents);
    }
    for (const file of proposal.deleted) {
      read(file);
      if (texts.has(file) || file === `${this.project.library}.lean`) throw new LeanError(`${file} cannot be deleted`);
    }
    for (const [file, text] of texts) {
      if (!existsSync(join(this.tree, file)) && !this.deleted.has(file)) this.created.add(file);
      this.deleted.delete(file);
      this.files.set(file, text);
      await Promise.all([this.tree, this.changes].map((place) => Bun.write(join(place, file), text)));
    }
    for (const file of proposal.deleted) {
      this.files.delete(file);
      this.deleted.add(file);
      await Promise.all([this.tree, this.changes].map((place) => rm(join(place, file), { force: true })));
    }
  }
}
