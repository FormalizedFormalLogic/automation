// Merge main into a pull request that is to be merged but cannot be, and repair what that breaks.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getLogger } from "@logtape/logtape";
import { collect, pullRequest, Refused } from "./evidence.ts";
import { git, LeanError, PINS, Project } from "./lean.ts";
import { clock, step } from "./progress.ts";
import { mergePrompt } from "./prompts.ts";
import { Skipped } from "./repair.ts";
import { inLibrary, withModel } from "./review.ts";
import { run } from "./sandbox.ts";
import settings from "./settings.ts";
import { tame } from "./text.ts";
import { Workbench } from "./workbench.ts";

const logger = getLogger("merge");

/** A file of the merge that differs from main, as GitHub takes it: with its text, as a blob it has, or deleted. */
type Entry = { path: string; mode: string } & ({ content: string } | { sha: string | null });

/** A commit to make with the parents `head` and `main`. */
export interface Merged {
  head: string;
  main: string;
  tree: Entry[];
  /** What the model did and who it is, if it was needed. */
  repair: { summary: string; author: string } | null;
}

/** Merge two commits, conflicts included, into a commit in the clone. */
async function mergeCommits(project: Project, head: string, main: string) {
  // The root module is a sorted list of imports. Both sides of a conflict in it are kept; the audit tells if that is wrong.
  await Bun.write(join(project.path, ".git/info/attributes"), `${project.library}.lean merge=union\n`);
  const options = ["-c", "core.quotePath=false", "-c", "merge.conflictStyle=zdiff3"];
  const command = ["git", "-C", project.path, ...options, "merge-tree", "--write-tree", "--name-only", head, main];
  const { code, stdout, stderr } = await run(command, { timeout: 600 });
  if (code > 1) throw new LeanError(stderr);
  // The tree, the files with conflicts, an empty line, and what git says about them.
  const [listed = "", ...messages] = stdout.split("\n\n");
  const [tree, ...conflicts] = listed.trim().split("\n");
  const identity = ["-c", "user.name=ffl-automaton", "-c", "user.email=ffl-automaton@localhost"];
  const commit = await project.git(...identity, "commit-tree", tree!, "-p", head, "-p", main, "-m", "merge");
  return { commit, conflicts: code ? conflicts : [], messages: messages.join("\n\n") };
}

/** The mode and the blob of each file of a commit. */
async function blobs(project: Project, commit: string): Promise<Map<string, { mode: string; sha: string }>> {
  const listed = await git(["-C", project.path, "ls-tree", "-r", "-z", commit]);
  const files = listed.split("\0").filter(Boolean);
  return new Map(
    files.map((line) => {
      const [about, path] = line.split("\t") as [string, string];
      const [mode, , sha] = about.split(" ") as [string, string, string];
      return [path, { mode, sha }];
    }),
  );
}

/** What of a merge differs from main. */
async function difference(project: Project, { head, main, commit }: { head: string; main: string; commit: string }) {
  const [ours, theirs, merged] = await Promise.all([head, main, commit].map((one) => blobs(project, one)));
  const entries = new Map<string, Entry>();
  for (const [path, { mode, sha }] of merged!) {
    const old = theirs!.get(path);
    if (old?.sha === sha && old.mode === mode) continue;
    // GitHub has the blobs of the branch already. The others were merged line by line, so they are text.
    const known = ours!.get(path)?.sha === sha || old?.sha === sha;
    entries.set(path, { path, mode, ...(known ? { sha } : { content: await git(["-C", project.path, "cat-file", "blob", sha]) }) });
  }
  for (const [path, { mode }] of theirs!) if (!merged!.has(path)) entries.set(path, { path, mode, sha: null });
  return { entries, onMain: theirs! };
}

export async function merge(state: string, repo: string, pr: number, wanted?: string): Promise<Merged> {
  const limits = settings.repair;
  const deadline = clock() + limits.job * 1000;
  const job = join(state, "jobs", `${repo.split("/")[1]}-${pr}-${Date.now()}`);
  const workspace = join(job, "workspace");
  const project = new Project(state, repo, job, { ...settings.limits, build: limits.build, check: limits.build });
  try {
    const { head, open, evidence } = await pullRequest(repo, pr);
    if (!open || (wanted && head !== wanted)) throw new Skipped("the pull request has moved on");
    logger.info("{repo}#{pr} at {head}: preparing the merge", { repo, pr, head });
    step("preparing the project");
    const start = await project.clone(pr, head);
    const main = await project.git("rev-parse", "origin/HEAD");
    const changed = (await project.git("-c", "core.quotePath=false", "diff", "--name-only", "--no-renames", start, head)).split("\n");
    // The first are fetched with the network, and the App may not write the second.
    const strange = changed.find((file) => PINS.includes(file) || file.startsWith(".github/"));
    if (strange) throw new Refused(`the pull request changes \`${strange}\`, which is left to a human`);
    await project.buildTrusted(main);

    // All that git has to do comes first: the code of the pull request may change what it runs.
    const { commit, conflicts, messages } = await mergeCommits(project, head, main);
    logger.info(conflicts.length ? "conflicts in {conflicts}" : "no conflicts left", { conflicts });
    const { entries, onMain } = await difference(project, { head, main, commit });
    if (!entries.size) throw new Refused("`main` already has all that it changes");
    await collect(project, { base: main, head: commit, evidence }, workspace);
    for (const [name, to] of [["branch", head], ["main", main]] as const) {
      const patch = await git(["-C", project.path, "-c", "core.quotePath=false", "diff", "--no-ext-diff", "--no-color", start, to]);
      await Bun.write(join(workspace, `${name}.patch`), patch);
    }
    await Bun.write(join(workspace, "main.log"), await git(["-C", project.path, "log", `${start}..${main}`]));
    await Bun.write(join(workspace, "conflicts.txt"), messages);
    await project.git("checkout", "--quiet", "--detach", commit);

    const tree = join(workspace, "head");
    const missing = conflicts.find((file) => !existsSync(join(tree, file)));
    if (missing) throw new Refused(`the conflict in \`${missing}\` is left to a human`);
    const ours = inLibrary(project.library);
    // Lean overlooks markers in a comment.
    const marked = () => {
      const files = conflicts.filter((file) => existsSync(join(tree, file)) && /^[<|>]{7} |^={7}$/m.test(readFileSync(join(tree, file), "utf8")));
      return files.length ? `error: conflict markers are left in ${files.join(", ")}; nothing was built` : null;
    };
    const bench = new Workbench(project, job, workspace, (file) => ours(file) || conflicts.includes(file), marked);
    // Not every conflict leaves markers, so the model sees to all of them, whether it builds or not.
    if ((await bench.audit()) && !conflicts.length) return { head, main, tree: [...entries.values()], repair: null };

    return await withModel(async (model) => {
      const { summary } = await bench.work(model, "repairing the merge", (_, failed) => mergePrompt(conflicts, failed), limits.rounds, deadline);
      for (const [path, content] of bench.files) entries.set(path, { path, mode: entries.get(path)?.mode ?? onMain.get(path)?.mode ?? "100644", content });
      for (const path of bench.deleted) {
        const old = onMain.get(path);
        if (old) entries.set(path, { path, mode: old.mode, sha: null });
        else entries.delete(path);
      }
      return { head, main, tree: [...entries.values()], repair: { summary: tame(summary.trim()), author: model.author } };
    });
  } finally {
    await project.clean();
  }
}
