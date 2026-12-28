// Repair a dependency bump that does not build, on the branch of its pull request.

import { existsSync, readdirSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join, normalize } from "node:path";
import { collect, pullRequest, Refused } from "./evidence.ts";
import { git, LeanError, Project } from "./lean.ts";
import { ask } from "./models.ts";
import { log, step } from "./progress.ts";
import { bumpPrompt, Repair } from "./prompts.ts";
import { apply, inLibrary, reader, withModel } from "./review.ts";
import settings from "./settings.ts";
import { tame } from "./text.ts";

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
      log(`no changes of ${name}: ${error.message.slice(-200)}`);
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
  const deadline = Date.now() + limits.job * 1000;
  const job = join(state, "jobs", `${repo.split("/")[1]}-${pr}-${Date.now()}`);
  const workspace = join(job, "workspace");
  const project = new Project(state, repo, job, { ...settings.limits, build: limits.build, check: limits.build });
  try {
    const { head, open, evidence } = await pullRequest(repo, pr);
    if (!open || (wanted && head !== wanted)) throw new Skipped("the pull request has moved on");
    log(`${repo}#${pr} at ${head.slice(0, 7)}: preparing the repair`);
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
    log("building the dependencies");
    step("building the dependencies");
    try {
      await project.buildDependencies(await imported(project, tree));
    } catch (error) {
      if (!(error instanceof LeanError)) throw error;
      log(`the dependencies: ${error.message.slice(-1000)}`);
      throw new Skipped("a dependency does not build with these pins, and has to be repaired first");
    }

    const read = reader(tree);
    const changes = join(job, "changes");
    const files = new Map<string, string>();
    const deleted = new Set<string>();
    const created = new Set<string>();

    /** Returns whether the project passes as it is now. */
    const audit = async (): Promise<boolean> => {
      log("building");
      step("building the project");
      let output = "";
      try {
        await project.audit(changes, [...deleted]);
        return true;
      } catch (error) {
        if (!(error instanceof LeanError)) throw error;
        output = error.output || error.message;
        log(`it does not build: ${output.match(/^error: .*/gm)?.length ?? 0} errors`);
        return false;
      } finally {
        await Bun.write(join(workspace, "build.log"), `${output}\n`);
      }
    };

    /** All or nothing. Throws `LeanError` if it cannot be done. */
    const change = async (proposal: Repair): Promise<void> => {
      for (const file of [...proposal.created.map((one) => one.file), ...proposal.deleted]) {
        if (!ours(file) || normalize(file) !== file) throw new LeanError(`${file} is not a file of the library`);
      }
      const texts = apply(proposal.edits, read, ours, limits.changed_lines);
      for (const { file, contents } of proposal.created) {
        if (existsSync(join(tree, file))) throw new LeanError(`${file} exists already: use edits`);
        texts.set(file, contents);
      }
      for (const file of proposal.deleted) {
        read(file);
        if (texts.has(file) || file === `${project.library}.lean`) throw new LeanError(`${file} cannot be deleted`);
      }
      for (const [file, text] of texts) {
        if (!existsSync(join(tree, file)) && !deleted.has(file)) created.add(file);
        deleted.delete(file);
        files.set(file, text);
        await Promise.all([tree, changes].map((place) => Bun.write(join(place, file), text)));
      }
      for (const file of proposal.deleted) {
        files.delete(file);
        deleted.add(file);
        await Promise.all([tree, changes].map((place) => rm(join(place, file), { force: true })));
      }
    };

    if (await audit()) throw new Skipped("the project builds here, so what failed is something else");

    return await withModel(async (model) => {
      /** Ask until the project passes, and return the commit, or null if nothing is to be changed. */
      const attempt = async (aligning: boolean, rounds: number): Promise<Repaired | null> => {
        let builds = aligning;
        let failed: { proposal: Repair; error: string } | null = null;
        for (let i = 0; i < rounds && Date.now() < deadline; i++) {
          step(`${aligning ? "aligning with the dependencies" : "repairing"}, round ${i + 1} of at most ${rounds}`);
          const name = `explore-${aligning ? "align" : "repair"}-${i}`;
          const proposal: Repair = await project.explore(name, (lean) =>
            ask(model, bumpPrompt(builds, failed), Repair, {
              workspace,
              packages: join(project.path, ".lake/packages"),
              lean,
              timeout: limits.model,
            }),
          );
          if (!proposal.edits.length && !proposal.created.length && !proposal.deleted.length) {
            if (aligning) return null;
            throw new Refused(tame(proposal.reason.trim().replace(/\.$/, "")));
          }
          try {
            await change(proposal);
            failed = null;
          } catch (error) {
            if (!(error instanceof LeanError)) throw error;
            log(`not applied: ${error.message}`);
            failed = { proposal, error: error.message };
            continue;
          }
          builds = await audit();
          if (!builds) continue;
          return {
            head,
            files: [...files].map(([path, text]) => ({ path, contents: Buffer.from(text).toString("base64") })),
            deleted: [...deleted].filter((file) => !created.has(file)),
            summary: tame(proposal.summary.trim()),
            author: model.author,
          };
        }
        if (aligning) return null;
        throw new Refused("no version of the repair builds");
      };

      const repaired = await attempt(false, limits.rounds);
      log("repaired; aligning with the dependencies");
      try {
        return (await attempt(true, limits.alignments)) ?? repaired!;
      } catch (error) {
        // What builds is not given up for what would only be nicer.
        log(`not aligned: ${error}`);
        return repaired!;
      }
    });
  } finally {
    await project.clean();
  }
}
