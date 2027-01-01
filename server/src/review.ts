// Review a pull request: collect the evidence, ask the model, check with Lean, and write it up.

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { getLogger } from "@logtape/logtape";
import type { z } from "zod";
import { collect, openPoints, pullRequest, Refused, rejections, Stuck } from "./evidence.ts";
import { LeanError, Project } from "./lean.ts";
import { ask, type Model, ModelError } from "./models.ts";
import { clock, step } from "./progress.ts";
import { checkPrompt, type Finding, Findings, FirstLook, repairPrompt, reviewPrompt, type Verdict, Verdicts } from "./prompts.ts";
import settings from "./settings.ts";
import {
  type Edit,
  edited,
  type Language,
  type Outcome,
  patch,
  type Point,
  type Read,
  type Review,
  writeUp,
} from "./text.ts";

const logger = getLogger("review");

export { Refused, Stuck };

/** Lean cannot be used on the pull request as it is at `head`. Another commit may change that. */
export class Unusable extends Stuck {
  readonly head: string;

  constructor(reason: string, head: string) {
    super(reason);
    this.head = head;
  }
}

/** The points that survived the second look, the most important first. */
export function select(findings: Finding[], verdicts: Verdict[]): Finding[] {
  const kept = new Map<number, number>();
  for (const { index, keep, importance } of verdicts) if (keep && findings[index]) kept.set(index, importance);
  return [...kept].sort(([i, a], [j, b]) => b - a || i - j).map(([index]) => findings[index]!);
}

/** Whether a file is a Lean file of the library. */
export const inLibrary = (library: string) => (file: string) =>
  (file === `${library}.lean` || file.startsWith(`${library}/`)) && !file.split("/").includes("..") && file.endsWith(".lean");

/** A way to read the files of a directory. */
export const reader = (directory: string): Read => (file) => {
  const path = join(directory, file);
  if (!existsSync(path) || !statSync(path).isFile()) throw new LeanError(`there is no file ${file}`);
  return readFileSync(path, "utf8");
};

/** The new text of each edited file. Only existing files that are `allowed` can be edited, and at most `most` lines added and removed. */
export function apply(edits: Edit[], read: Read, allowed: (file: string) => boolean, most = Infinity): Map<string, string> {
  const texts = new Map<string, string>();
  for (const { file, old, new: replacement } of edits) {
    if (!allowed(file)) throw new LeanError(`${file} is not a file that may be edited`);
    const text = texts.get(file) ?? read(file);
    const count = old ? text.split(old).length - 1 : 0;
    if (count !== 1) throw new LeanError(`the text to replace occurs ${count} times in ${file}`);
    texts.set(file, text.replace(old, () => replacement));
  }
  if (!edits.length) return texts;
  const size = patch(edits, read)
    .split("\n")
    .filter((row) => /^[+-]/.test(row) && !/^(\+\+\+|---) /.test(row)).length;
  if (!size) throw new LeanError("the edits change nothing");
  if (size > most) {
    throw new LeanError(`the change adds and removes ${size} lines, over the ${most} allowed: describe it instead`);
  }
  return edited(edits, read);
}

/** What a reviewer needs from the outside. */
export interface Tools {
  ask<T>(prompt: string, schema: z.ZodType<T>): Promise<T>;
  /** Throws `LeanError` if the change does not build. */
  check(finding: Finding): Promise<void>;
  language: Language;
  /** What the maintainer who asked said besides. */
  message: string;
  /** How many points of earlier reviews are open. */
  open: number;
}

/** The point with the outcome of its check, or nothing if it did not hold up. */
export async function settle(finding: Finding, tools: Tools, repairs = settings.points.repairs): Promise<Point | null> {
  if (!finding.edits.length && !finding.demonstration) return { ...finding, checked: false };
  try {
    await tools.check(finding);
    return { ...finding, checked: true };
  } catch (error) {
    if (!(error instanceof LeanError)) throw error;
    logger.warn("rejected: {file}:{line}", { file: finding.file, line: finding.line, finding, output: error.message });
    if (!repairs) return null;
    const prompt = repairPrompt(finding, error.message, tools.language);
    const [repaired] = (await tools.ask(prompt, Findings)).findings;
    return repaired ? settle({ ...repaired, previous: finding.previous }, tools, repairs - 1) : null;
  }
}

export async function findPoints(tools: Tools): Promise<Pick<Outcome, "points" | "obsolete">> {
  const deadline = clock() + settings.limits.job * 1000;
  step("looking for points");
  const prompt = await reviewPrompt(tools.language, tools.message, tools.open > 0);
  const { findings: made, obsolete } = await tools.ask(prompt, FirstLook);
  // An index that no open point has would lift the point over the limits on new ones.
  const findings = made.map((one) => (one.previous === null || (one.previous >= 0 && one.previous < tools.open) ? one : { ...one, previous: null }));
  logger.info("{count} candidates", { count: findings.length });
  if (!findings.length) return { points: [], obsolete };
  step(`trying to refute ${findings.length} candidates`);
  const { verdicts } = await tools.ask(await checkPrompt(findings, tools.message, tools.language), Verdicts);
  for (const verdict of verdicts) logger.info("verdict {verdict}", { verdict });
  for (const { index, keep, reason } of verdicts) {
    const previous = findings[index]?.previous ?? null;
    if (!keep && previous !== null) obsolete.push({ previous, reason });
  }
  // Those that are open already come first, and do not count against the limits on new ones.
  const selected = select(findings, verdicts).sort((a, b) => Number(a.previous === null) - Number(b.previous === null));
  const points: Point[] = [];
  for (const [index, finding] of selected.entries()) {
    const fresh = points.filter(({ previous }) => previous === null);
    if (clock() > deadline) break;
    if (finding.previous === null && fresh.length === settings.points.total) break;
    step(`checking point ${index + 1} of ${selected.length}`);
    const point = await settle(finding, tools);
    const questions = fresh.filter(({ checked }) => !checked).length;
    if (point && (point.checked || point.previous !== null || questions < settings.points.unchecked)) points.push(point);
  }
  return { points, obsolete };
}

async function build(project: Project, head: string): Promise<void> {
  try {
    await project.build(head);
  } catch (error) {
    if (!(error instanceof LeanError)) throw error;
    logger.warn("the pull request does not build", { output: error.message });
    throw new Unusable("the pull request does not build", head);
  }
}

/** A pull request, laid out for a model and built. */
export interface Pull {
  name: string;
  /** The directory that the model sees. */
  workspace: string;
  head: string;
  diff: string;
  read: Read;
  ask<T>(model: Model, prompt: string, schema: z.ZodType<T>): Promise<T>;
  /** The new text of the edited files. Throws `LeanError` if the project does not build with them. */
  check(proposal: Pick<Finding, "edits" | "demonstration">, most?: number): Promise<Map<string, string>>;
}

/** Prepare a pull request for as long as `use` takes, or throw `Unusable`. `state` is where toolchains and records are kept. */
export async function opened<T>(state: string, repo: string, pr: number, use: (pull: Pull) => Promise<T>): Promise<T> {
  const name = `${repo.split("/")[1]}-${pr}-${Date.now()}`;
  const job = join(state, "jobs", name);
  const workspace = join(job, "workspace");
  const project = new Project(state, repo, job, settings.limits);
  try {
    const { head, target, evidence } = await pullRequest(repo, pr);
    logger.info("{repo}#{pr} at {head}: preparing", { repo, pr, head });
    step("preparing the project");
    // Only what is on main is built with the network. What the pull request changes is another matter: it may be
    // based on the branch of another one, and GitHub takes comments only on the lines that differ from that.
    const trusted = await project.clone(pr, head);
    if (await project.repinned(trusted, head)) throw new Unusable("the pull request changes the dependencies", head);
    await project.buildTrusted(trusted);
    const base = await project.git("merge-base", `origin/${target}`, head);
    const diff = await collect(project, { base, head, evidence }, workspace);
    step("building the pull request");
    await build(project, head);

    const read = reader(join(workspace, "head"));
    let steps = 0;
    return await use({
      name,
      workspace,
      head,
      diff,
      read,
      async ask(model, prompt, schema) {
        const view = { workspace, packages: join(project.path, ".lake/packages"), timeout: settings.limits.model };
        return project.explore(`explore-${++steps}`, (lean) => ask(model, prompt, schema, { ...view, lean }));
      },
      async check({ edits, demonstration }, most) {
        const sources = apply(edits, read, inLibrary(project.library), most);
        await project.check(`check-${++steps}`, sources, demonstration);
        return sources;
      },
    });
  } finally {
    await project.clean();
  }
}

/** Let the first model do it that can. */
export async function withModel<T>(use: (model: Model, name: string) => Promise<T>): Promise<T> {
  logger.info("asking");
  for (const key of settings.models) {
    const model = settings.model[key]!;
    try {
      return await use(model, model.name ?? key);
    } catch (error) {
      if (!(error instanceof ModelError)) throw error;
    }
  }
  throw new Stuck("no model gave an answer");
}

/** What is wanted of a review. */
export interface Wish {
  language: Language;
  /** The comment that asks for it, if one does. */
  comment?: number;
  /** What it says besides. */
  message?: string;
}

/** Review a pull request, and return what to post. Without Lean nothing could be checked, so then it throws `Unusable`. */
export async function review(state: string, repo: string, pr: number, wish: Wish): Promise<Review> {
  const { language, comment, message = "" } = wish;
  const request = comment ? `https://github.com/${repo}/pull/${pr}#issuecomment-${comment}` : null;
  return opened(state, repo, pr, async (pull) => {
    const { name: record, head } = pull;
    await Bun.write(join(pull.workspace, "rejections.json"), JSON.stringify(await rejections(), null, 1));
    const earlier = await openPoints(repo, pr);
    const listed = earlier.map(({ file, line, point }, index) => ({ index, file, line, point }));
    if (earlier.length) await Bun.write(join(pull.workspace, "open-points.json"), JSON.stringify(listed, null, 1));
    const outcome = await withModel(async (model, name): Promise<Outcome> => {
      const found = await findPoints({
        language,
        message,
        open: earlier.length,
        ask: (prompt, schema) => pull.ask(model, prompt, schema),
        check: async (finding) => void (await pull.check(finding, settings.points.changed_lines)),
      });
      return { record, head, model: name, language, request, earlier, ...found };
    });
    await Bun.write(join(state, "records", `${record}.json`), JSON.stringify(outcome, null, 1));
    return writeUp(outcome, pull.diff, pull.read);
  });
}
