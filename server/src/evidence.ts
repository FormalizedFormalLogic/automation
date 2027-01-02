// What the model is given to read.

import { cp, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { getLogger } from "@logtape/logtape";
import { throttling } from "@octokit/plugin-throttling";
import { Octokit } from "@octokit/rest";
import { git, type Project } from "./lean.ts";
import { ROOT } from "./prompts.ts";
import { run } from "./sandbox.ts";
import settings from "./settings.ts";
import { recordOf } from "./text.ts";

const logger = getLogger("evidence");

/** What was asked for cannot be done, for a reason worth telling whoever asked. */
export class Refused extends Error {}

/** It cannot be done because of a build or of this machine. That is said in the log only, never on GitHub or the dashboard. */
export class Stuck extends Error {}

/** Wait until GitHub takes requests again, rather than fail, but not more than twice for one request. */
function waitOut(seconds: number, { url }: { url?: string }, _: unknown, retries: number): boolean {
  logger.warn("GitHub limits the requests to {url} for {seconds}s", { url, seconds });
  return retries < 2;
}

// Everything read is public; a token only raises the limit on requests, from 60 an hour, which a few reviews use up.
const GitHub = Octokit.plugin(throttling);
const github = new GitHub({ auth: process.env.GH_TOKEN, throttle: { onRateLimit: waitOut, onSecondaryRateLimit: waitOut } });

export async function pullRequest(repo: string, pr: number) {
  const [owner, name] = repo.split("/") as [string, string];
  const target = { owner, repo: name };
  const [{ data: pull }, general, inline] = await Promise.all([
    github.rest.pulls.get({ ...target, pull_number: pr }),
    github.paginate(github.rest.issues.listComments, { ...target, issue_number: pr, per_page: 100 }),
    github.paginate(github.rest.pulls.listReviewComments, { ...target, pull_number: pr, per_page: 100 }),
  ]);
  const discussion = [
    ...general.map((c) => ({ author: c.user?.login, text: c.body })),
    ...inline.map((c) => ({ author: c.user?.login, file: c.path, line: c.line, text: c.body })),
  ];
  return { head: pull.head.sha, target: pull.base.ref, open: pull.state === "open", evidence: { title: pull.title, description: pull.body, discussion } };
}

/** A comment on a line of a pull request. */
export async function reviewComment(repo: string, id: number) {
  const [owner, name] = repo.split("/") as [string, string];
  const { data } = await github.rest.pulls.getReviewComment({ owner, repo: name, comment_id: id });
  return { file: data.path, line: data.line ?? data.original_line ?? null, text: data.body };
}

/** A point of an earlier review whose thread nobody has resolved. */
export interface OpenPoint {
  /** The comment that made it, and its address. */
  comment: number;
  url: string;
  file: string;
  /** Null if the line is no longer there. */
  line: number | null;
  point: string;
}

interface Threads {
  repository: {
    pullRequest: {
      reviewThreads: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: {
          isResolved: boolean;
          path: string;
          line: number | null;
          comments: { nodes: { databaseId: number; url: string; body: string; author: { __typename: string; login: string } | null }[] };
        }[];
      };
    };
  };
}

/** The points of the pull request that are still open. A review without them is better than none. */
export async function openPoints(repo: string, pr: number): Promise<OpenPoint[]> {
  const [owner, name] = repo.split("/") as [string, string];
  // Only GraphQL says whether a thread is resolved.
  const query = `query ($owner: String!, $name: String!, $pr: Int!, $after: String) {
    repository(owner: $owner, name: $name) { pullRequest(number: $pr) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { isResolved path line comments(first: 1) { nodes { databaseId url body author { __typename login } } } }
      }
    } }
  }`;
  const found: OpenPoint[] = [];
  try {
    let after: string | null = null;
    do {
      const answer: Threads = await github.graphql(query, { owner, name, pr, after });
      const { nodes, pageInfo } = answer.repository.pullRequest.reviewThreads;
      for (const { isResolved, path, line, comments } of nodes) {
        const first = comments.nodes[0];
        // Anybody can copy the marker, but not write under the name of the App.
        if (isResolved || first?.author?.__typename !== "Bot" || first.author.login !== "ffl-automaton") continue;
        // An answer to a maintainer proposes nothing, and is left for them to read.
        if (!recordOf(first.body) || first.body.startsWith("**answer**")) continue;
        // What says how to reply, and the marker, are no part of the point.
        const point = first.body.replace(/\s*(<sub>(?:(?!<sub>)[^])*<\/sub>\s*)?<!-- ffl-automaton:point [^>]*-->\s*$/, "");
        found.push({ comment: first.databaseId, url: first.url, file: path, line, point });
      }
      after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
    } while (after);
  } catch (error) {
    logger.warn("the open points of {repo}#{pr} could not be read", { repo, pr, error });
    return [];
  }
  return found;
}

/** A point of an earlier review that a maintainer did not want. */
interface Rejection {
  project: string;
  /** The address of the rejection. */
  url: string;
  file: string;
  point: string;
  /** Empty if none was given. */
  reason: string;
}

const REJECT = /^[ \t]*@ffl-automaton[ \t]+reject\b[ \t]*/m;

/** The points rejected in one project. The comments on GitHub are the only record: to edit one or delete it is to change it. */
async function rejectionsIn(name: string): Promise<Rejection[]> {
  const target = { owner: settings.owner, repo: name };
  const since = `${settings.rejections.since}T00:00:00Z`;
  const comments = await github.paginate(github.rest.pulls.listReviewCommentsForRepo, { ...target, since, per_page: 100 });
  const known = new Map(comments.map((c) => [c.id, c]));
  const found: Rejection[] = [];
  for (const c of comments) {
    if (!c.in_reply_to_id || c.user?.type === "Bot" || !REJECT.test(c.body)) continue;
    // The worker gave the reaction after looking at the rights of the author, but others can give it as well.
    if (!["OWNER", "MEMBER", "COLLABORATOR"].includes(c.author_association) || !c.reactions?.eyes) continue;
    const point =
      known.get(c.in_reply_to_id) ?? (await github.rest.pulls.getReviewComment({ ...target, comment_id: c.in_reply_to_id })).data;
    if (!recordOf(point.body)) continue;
    found.push({ project: name, url: c.html_url, file: point.path, point: point.body, reason: c.body.replace(REJECT, "").trim() });
  }
  return found;
}

/** The points rejected in all projects. A review without some of them is better than none. */
export async function rejections(): Promise<Rejection[]> {
  const projects = [...settings.siblings, ...settings.retired];
  const found = await Promise.allSettled(projects.map(rejectionsIn));
  return found.flatMap((one, i) => {
    if (one.status === "fulfilled") return one.value;
    logger.warn("the rejections in {project} could not be read", { project: projects[i], error: one.reason });
    return [];
  });
}

/** An issue, with the comments of those who belong to the project: anybody can write the others. */
export async function issue(repo: string, number: number) {
  const [owner, name] = repo.split("/") as [string, string];
  const target = { owner, repo: name, issue_number: number };
  const [{ data }, comments] = await Promise.all([
    github.rest.issues.get(target),
    github.paginate(github.rest.issues.listComments, { ...target, per_page: 100 }),
  ]);
  const discussion = comments
    .filter((c) => ["OWNER", "MEMBER", "COLLABORATOR"].includes(c.author_association) && c.user?.type !== "Bot")
    .map((c) => ({ author: c.user?.login, text: c.body }));
  return { open: data.state === "open", evidence: { title: data.title, description: data.body, discussion } };
}

/** Links become plain files, and what a model would take for its own configuration goes. */
const PLAIN = ["-c", "core.symlinks=false", "-c", "advice.detachedHead=false"];

async function dropConfiguration(directory: string): Promise<void> {
  const names = ["CLAUDE.md", "CLAUDE.local.md", ".claude", ".codex", ".git"];
  const either = names.flatMap((name, i) => [...(i ? ["-o"] : []), "-name", name]);
  await run(["find", directory, "(", ...either, ")", "-prune", "-exec", "rm", "-rf", "{}", "+"], { timeout: 60 });
}

/** Copy a project of ours as it is on main, and return the commit. */
export async function copy(name: string, target: string): Promise<string> {
  const url = `https://github.com/${settings.owner}/${name}`;
  await git([...PLAIN, "clone", "--quiet", "--depth=1", "-c", "core.symlinks=false", url, target]);
  const head = await git(["-C", target, "rev-parse", "HEAD"]);
  await dropConfiguration(target);
  return head.trim();
}

/** Lay out the workspace, and return the diff. */
export async function collect(
  project: Project,
  { base, head, evidence }: { base: string; head: string; evidence: object },
  workspace: string,
): Promise<string> {
  const diff = await project.git("-c", "core.quotePath=false", "diff", "--no-ext-diff", "--no-color", base, head);
  if (diff.length > settings.max_diff_bytes) throw new Refused("the diff is too large; split the pull request");
  await Bun.write(join(workspace, "diff.patch"), `${diff}\n`);
  await Bun.write(join(workspace, "pull-request.json"), JSON.stringify(evidence, null, 1));
  for (const [name, commit] of [["base", base], ["head", head]] as const) {
    const tree = join(workspace, name);
    await mkdir(tree, { recursive: true });
    const index = { GIT_INDEX_FILE: `${tree}.index` };
    await git(["-C", project.path, ...PLAIN, `--work-tree=${tree}`, "checkout", commit, "--", "."], index);
    await dropConfiguration(tree);
  }
  await cp(join(ROOT, "directions"), join(workspace, "directions"), { recursive: true });
  await cp(join(ROOT, "AGENTS.md"), join(workspace, "directions/AGENTS.md"));
  // The dependencies are mounted here.
  await mkdir(join(workspace, "deps"));
  const present = new Set([project.library, ...(await readdir(join(project.path, ".lake/packages")))]);
  const missing = settings.siblings.filter((name) => !present.has(name));
  await Promise.all(missing.map((name) => copy(name, join(workspace, "siblings", name))));
  return diff;
}
