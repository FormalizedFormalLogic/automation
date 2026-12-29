// Repair a dependency bump that does not build, on the branch of its pull request.

import { existsSync, readdirSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { getLogger } from "@logtape/logtape";
import { collect, pullRequest, Refused } from "./evidence.ts";
import { git, LeanError, Project } from "./lean.ts";
import { clock, step } from "./progress.ts";
import { bumpPrompt } from "./prompts.ts";
import { inLibrary, withModel } from "./review.ts";
import settings from "./settings.ts";
import { tame } from "./text.ts";
import { Workbench } from "./workbench.ts";

const logger = getLogger("repair");

/** A commit to make on top of `head`, with the contents of its files in base64. */
export interface Repaired {
  head: string;
  files: { path: string; contents: string }[];
  deleted: string[];
  summary: string;
  author: string;
}

/** There is nothing to repair here, for a reason that needs nobody's attention. */
export class Skipped extends Error {}

const PINS = ["lake-manifest.json", "lakefile.toml", "lean-toolchain"];

interface Pin {
  name: string;
  rev: string;
}

/** What changed in the dependencies that moved. Only before any code of the project has run. */
async function upstream(project: Project, base: string, head: string, directory: string): Promise<void> {
  const pins = async (commit: string): Promise<Pin[]> =>
    JSON.parse(await project.git("show", `${commit}:lake-manifest.json`)).packages;
  await mkdir(directory, { recursive: true });
  const before = new Map((await pins(base)).map(({ name, rev }) => [name, rev]));
  for (const { name, rev } of await pins(head)) {
    const old = before.get(name);
    if (!old || old === rev) continue;
    const at = ["-C", join(project.path, ".lake/packages", name)];
    try {
      const patch = await git([...at, "diff", "--no-ext-diff", "--no-color", old, rev, "--", "*.lean"]);
      await Bun.write(join(directory, `${name}.patch`), patch);
      await Bun.write(join(directory, `${name}.log`), await git([...at, "log", "--oneline", `${old}..${rev}`]));
    } catch (error) {
      // An old commit that is gone from the history is no reason to give up.
      if (!(error instanceof LeanError)) throw error;
      logger.warn("no changes of {name}", { name, output: error.message });
    }
  }
}

/** The modules of the dependencies that the library imports, as far as they still exist. */
async function imported(project: Project, sources: string): Promise<string[]> {
  const packages = join(project.path, ".lake/packages");
  const places = readdirSync(packages).map((name) => join(packages, name));
  const modules = new Set<string>();
  for await (const file of new Bun.Glob("**/*.lean").scan(sources)) {
    if (!inLibrary(project.library)(file)) continue;
    const text = await Bun.file(join(sources, file)).text();
    for (const [, name] of text.matchAll(/^(?:(?:public|private|meta) )*import (?:all )?(\S+)/gm)) modules.add(name!);
  }
  return [...modules].filter((name) => places.some((place) => existsSync(join(place, `${name.replaceAll(".", "/")}.lean`))));
}

export async function repair(state: string, repo: string, pr: number, wanted?: string): Promise<Repaired> {
  const limits = settings.repair;
  const deadline = clock() + limits.job * 1000;
  const job = join(state, "jobs", `${repo.split("/")[1]}-${pr}-${Date.now()}`);
  const workspace = join(job, "workspace");
  const project = new Project(state, repo, job, { ...settings.limits, build: limits.build, check: limits.build });
  try {
    const { head, open, evidence } = await pullRequest(repo, pr);
    if (!open || (wanted && head !== wanted)) throw new Skipped("the pull request has moved on");
    logger.info("{repo}#{pr} at {head}: preparing the repair", { repo, pr, head });
    step("preparing the project");
    const base = await project.clone(pr, head);
    const ours = inLibrary(project.library);
    // Fetching the dependencies has the network, so nothing that it runs may come from the branch.
    const changed = await project.git("-c", "core.quotePath=false", "diff", "--name-only", "--no-renames", base, head);
    const strange = changed.split("\n").find((file) => file && !ours(file) && ![...PINS, "forgive.yml"].includes(file));
    if (strange) throw new Refused(`the branch also changes \`${strange}\``);
    await project.git("checkout", "--quiet", "--detach", head);
    await project.fetchDependencies();
    await collect(project, { base, head, evidence }, workspace);
    await upstream(project, base, head, join(workspace, "upstream"));

    const tree = join(workspace, "head");
    step("building the dependencies");
    try {
      await project.buildDependencies(await imported(project, tree));
    } catch (error) {
      if (!(error instanceof LeanError)) throw error;
      throw new Skipped("a dependency does not build with these pins, and has to be repaired first");
    }

    const bench = new Workbench(project, job, workspace, ours);
    if (await bench.audit()) throw new Skipped("the project builds here, so what failed is something else");

    return await withModel(async (model) => {
      const attempt = async (aligning: boolean, rounds: number): Promise<Repaired> => {
        const { summary } = await bench.work(model, aligning ? "aligning with the dependencies" : "repairing", bumpPrompt, rounds, deadline, aligning);
        return {
          head,
          files: [...bench.files].map(([path, text]) => ({ path, contents: Buffer.from(text).toString("base64") })),
          deleted: bench.gone,
          summary: tame(summary.trim()),
          author: model.author,
        };
      };
      const repaired = await attempt(false, limits.rounds);
      logger.info("repaired; aligning with the dependencies");
      try {
        return await attempt(true, limits.alignments);
      } catch (error) {
        // What builds is not given up for what would only be nicer, and often there is nothing to align.
        logger.info("not aligned: {reason}", { reason: String(error) });
        return repaired;
      }
    });
  } finally {
    await project.clean();
  }
}
