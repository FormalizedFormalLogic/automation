// The server behind the reviews.
//
//   ffl-reviewbot                     take requests from the queue, for ever
//   ffl-reviewbot OWNER/NAME N [ja [MESSAGE]]
//                                     review one pull request and print it, posting nothing
//   ffl-reviewbot OWNER/NAME N apply COMMENT [MESSAGE]
//                                     print the commit for a comment of a review, committing nothing
//   ffl-reviewbot OWNER/NAME N repair
//                                     print the repair of a dependency bump that does not build, committing nothing
//   ffl-reviewbot OWNER/NAME N merge
//                                     print the merge of main into a pull request, repaired if necessary, committing nothing
//   ffl-reviewbot issue N             print the pull request for an issue about the directions, opening none
//
// It needs no access to GitHub beyond what is public: the worker posts what it hands over.

import { join } from "node:path";
import { getLogger } from "@logtape/logtape";
import { sign } from "@octokit/webhooks-methods";
import { z } from "zod";
import { accept, type Commit } from "./accept.ts";
import { type Draft, propose } from "./directions.ts";
import { remove } from "./lean.ts";
import { startLog } from "./log.ts";
import { type Merged, merge } from "./merge.ts";
import { currentStatus, type Ended, type Job, onChange, track } from "./progress.ts";
import { type Repaired, repair, Skipped } from "./repair.ts";
import { Refused, review, Stuck, Unusable } from "./review.ts";
import { PATH } from "./sandbox.ts";
import settings from "./settings.ts";
import { Language, type Review } from "./text.ts";
import { inTurn } from "./turns.ts";

const logger = getLogger("server");

/** Something to be done on the commit `head`, and the check that shows how far it is. */
const Task = z.object({ head: z.string(), check: z.int() });
type Task = z.infer<typeof Task>;

/** What the worker puts in the queue, as JSON. */
const Request = z.object({
  /** By which the dashboard knows it. */
  id: z.string().optional(),
  repository: z.string(),
  pr: z.int().positive(),
  wanted: z.union([z.object({ review: z.object({ language: Language, comment: z.int().optional(), message: z.string(), check: z.int().optional() }) }), z.object({ apply: z.int(), message: z.string().default("") }), z.object({ repair: Task }), z.object({ merge: Task })]),
});
type Request = z.infer<typeof Request>;

/** The other thing it puts there: an issue about the directions that wants a pull request. */
const Issue = z.object({ id: z.string().optional(), issue: z.int().positive() });

/** A review that has to wait until Lean can be used, and what was wanted of it. */
interface Held {
  head: string;
  language: Language;
  message: string;
}

/** What the worker takes at `/results`, as JSON, signed the way GitHub signs its webhooks. */
interface Result {
  repository: string;
  pr: number;
  /** The comment that was accepted, or else the one that asked for a review, if one did. */
  comment?: number;
  request?: number;
  /** The check that shows how far a review is. */
  check?: number;
  /** A `failure` is empty if its reason is a build or this machine. */
  outcome: { started: true } | { review: Review } | { commit: Commit } | { held: Held } | { failure: string };
}

type Progress<T> = { started: true } | T | { skipped: string } | { failure: string };

/** What the worker takes there for a dependency bump, and for a pull request that main was merged into. */
type Fixed = { repository: string; pr: number; check: number } & ({ bump: Progress<{ repaired: Repaired }> } | { merge: Progress<{ merged: Merged }> });

/** What the worker takes there for an issue about the directions. */
interface Answer {
  issue: number;
  outcome: { draft: Draft } | { failure: string };
}

const STATE = "/state";
const PAUSE = 10_000;
/** Of a result that could not be posted, nothing more is said on GitHub. */
const LOST = { failure: "" };
/** How often the worker is told that the server is still there. */
const PULSE = 60_000;

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/**
 * One server at a time: what keeps its jobs from getting in each other's way does not reach beyond it.
 * The lock is held by the returned process, which ends with this one.
 */
async function lock() {
  const holder = Bun.spawn(["flock", "-n", join(STATE, "lock"), "sh", "-c", "echo held; exec cat"], {
    env: { PATH },
    stdin: "pipe",
    stdout: "pipe",
  });
  const { done } = await holder.stdout.getReader().read();
  if (done) throw new Error("another server is running");
  return holder;
}

class HttpError extends Error {
  readonly status: number;

  constructor(host: string, status: number) {
    super(`${host} answered ${status}`);
    this.status = status;
  }
}

async function post(url: string, body: string, headers: Record<string, string>): Promise<Response> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body,
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new HttpError(new URL(url).host, response.status);
  return response;
}

interface Message {
  id: string;
  body: string;
  attempts: number;
  lease_id: string;
}

async function queue(action: "pull" | "ack", data: object): Promise<Message[]> {
  const path = `accounts/${setting("CLOUDFLARE_ACCOUNT_ID")}/queues/${setting("QUEUE_ID")}/messages/${action}`;
  const headers = { Authorization: `Bearer ${setting("QUEUE_TOKEN")}` };
  const response = await post(`https://api.cloudflare.com/client/v4/${path}`, JSON.stringify(data), headers);
  const answer = (await response.json()) as { result?: { messages?: Message[] } };
  return answer.result?.messages ?? [];
}

/** To the worker, signed. */
async function tell(path: "/results" | "/status", data: object): Promise<void> {
  const body = JSON.stringify(data);
  await post(`${settings.worker}${path}`, body, { "X-Signature-256": await sign(setting("RESULTS_SECRET"), body) });
}

/** A commit is `outdated` if the pull request has moved on. What is `lost` could not be posted at all. */
async function handOver(result: Result | Answer | Fixed): Promise<"taken" | "outdated" | "lost"> {
  for (const wait of [5, 20, 80, 0]) {
    try {
      await tell("/results", result);
      return "taken";
    } catch (error) {
      if (error instanceof HttpError && error.status === 409) return "outdated";
      logger.warn("handing over failed", { error });
      await Bun.sleep(wait * 1000);
    }
  }
  return "lost";
}

/** Keep the dashboard up to date. It only informs, so nothing waits for it, and nothing fails with it. */
function report(): void {
  let busy = false;
  let stale = false;
  let reached = true;
  const send = async () => {
    stale = true;
    // One at a time, so that an older status never overwrites a newer one.
    if (busy) return;
    busy = true;
    while (stale) {
      stale = false;
      try {
        await tell("/status", currentStatus());
        reached = true;
      } catch (error) {
        if (reached) logger.warn("the dashboard cannot be reached", { error });
        reached = false;
      }
    }
    busy = false;
  };
  onChange(send);
  setInterval(send, PULSE);
  void send();
}

/** What the dashboard says of a job that was handed over. */
function ended(outcome: Exclude<Result["outcome"] | Answer["outcome"], { started: true }> | { repaired: Repaired } | { merged: Merged } | { skipped: string }, handed: "taken" | "outdated" | "lost"): Ended {
  if (handed === "lost") return { result: "failed", text: "it could not be done" };
  if (handed === "outdated") return { result: "skipped", text: "the pull request has moved on" };
  if ("failure" in outcome) return { result: "failed", text: outcome.failure || "it could not be done" };
  if ("skipped" in outcome) return { result: "skipped", text: outcome.skipped };
  if ("held" in outcome) return { result: "skipped", text: "on hold" };
  if ("review" in outcome) return { result: "done", text: outcome.review.body.split("\n")[0]! };
  if ("draft" in outcome) return { result: "done", text: outcome.draft.title };
  if ("merged" in outcome) return { result: "done", text: outcome.merged.repair ? "merged and repaired" : "merged" };
  const count = "commit" in outcome ? outcome.commit.files.length : outcome.repaired.files.length + outcome.repaired.deleted.length;
  return { result: "done", text: `${count} ${count === 1 ? "file" : "files"} changed` };
}

/** What to tell whoever asked. Whatever is not about what they asked for stays in the log. */
function failure(error: unknown): { failure: string } {
  if (error instanceof Refused) return { failure: error.message };
  if (error instanceof Stuck) logger.warn("it could not be done: {reason}", { reason: error.message });
  else logger.error("something unexpected went wrong", { error });
  return { failure: "" };
}

async function answer(issue: number, attempts: number): Promise<Ended> {
  let outcome: Answer["outcome"];
  try {
    if (attempts > 2) throw new Stuck("it was interrupted twice");
    outcome = { draft: await propose(STATE, issue) };
  } catch (error) {
    outcome = failure(error);
  }
  return ended(outcome, await handOver({ issue, outcome }));
}

/** If the branch has moved on meanwhile, the worker comes back with its new commit if that needs it too. */
async function fix(repository: string, pr: number, kind: "repair" | "merge", { head, check }: Task, attempts: number): Promise<Ended> {
  const repo = `${settings.owner}/${repository}`;
  const about = { repository, pr, check };
  await handOver(kind === "merge" ? { ...about, merge: { started: true } } : { ...about, bump: { started: true } });
  let outcome: { repaired: Repaired } | { merged: Merged } | { skipped: string } | { failure: string };
  try {
    if (attempts > 2) throw new Stuck("it was interrupted twice");
    outcome = kind === "merge" ? { merged: await merge(STATE, repo, pr, head) } : { repaired: await repair(STATE, repo, pr, head) };
  } catch (error) {
    outcome = error instanceof Skipped ? { skipped: error.message } : failure(error);
  }
  const tellOf = (one: typeof outcome) => handOver({ ...about, [kind === "merge" ? "merge" : "bump"]: one } as Fixed);
  const handed = await tellOf(outcome);
  // Otherwise the check would go on for ever.
  if (handed === "lost" && !("failure" in outcome)) await tellOf(LOST);
  return ended(outcome, handed);
}

async function work({ repository, pr, wanted }: Request, attempts: number): Promise<Ended> {
  if ("repair" in wanted) return fix(repository, pr, "repair", wanted.repair, attempts);
  if ("merge" in wanted) return fix(repository, pr, "merge", wanted.merge, attempts);
  const repo = `${settings.owner}/${repository}`;
  const about = "apply" in wanted ? { comment: wanted.apply } : { request: wanted.review.comment, check: wanted.review.check };
  if (about.check) await handOver({ repository, pr, ...about, outcome: { started: true } });
  for (let round = 0; ; round++) {
    let outcome: Exclude<Result["outcome"], { started: true }>;
    try {
      if (attempts > 2) throw new Stuck("it was interrupted twice");
      if (round > 2) throw new Refused("the pull request keeps changing");
      outcome =
        "apply" in wanted
          ? { commit: await accept(STATE, repo, pr, wanted.apply, wanted.message) }
          : { review: await review(STATE, repo, pr, wanted.review) };
    } catch (error) {
      if (error instanceof Unusable && "review" in wanted) {
        logger.info("on hold: {reason}", { reason: error.message });
        const { language, message } = wanted.review;
        outcome = { held: { head: error.head, language, message } };
      } else outcome = failure(error);
    }
    const handed = await handOver({ repository, pr, ...about, outcome });
    // Otherwise the check would go on for ever, and nobody would know.
    if (handed === "lost" && !("failure" in outcome)) await handOver({ repository, pr, ...about, outcome: LOST });
    if (handed !== "outdated") return ended(outcome, handed);
    logger.info("the pull request has moved on");
  }
}

/** What the dashboard shows of a request. */
function describe(request: Request | z.infer<typeof Issue>, id: string, attempt: number): Omit<Job, "started"> {
  const about = { id: request.id ?? id, attempt };
  if ("issue" in request) return { ...about, kind: "directions", repository: settings.directions.repository, number: request.issue };
  const kind = "repair" in request.wanted ? "repair" : "merge" in request.wanted ? "merge" : "apply" in request.wanted ? "apply" : "review";
  return { ...about, kind, repository: request.repository, number: request.pr };
}

async function serve(): Promise<void> {
  setting("RESULTS_SECRET");
  // Without it GitHub soon refuses to be read.
  setting("GH_TOKEN");
  report();
  logger.info("waiting for requests");
  await Promise.all(Array.from({ length: settings.parallel }, takeRequests));
}

/** Work through the queue, one request after the other. */
async function takeRequests(): Promise<never> {
  // One request may take its whole time limit and some more, and wait as long for each of the others;
  // until then nobody else gets it. The queue allows 12 hours at most.
  const longest = Math.max(settings.limits.job, settings.repair.job) * 2 + settings.limits.patience;
  const pull = { batch_size: 1, visibility_timeout_ms: Math.min(longest * settings.parallel, 12 * 60 * 60) * 1000 };
  while (true) {
    try {
      const messages = await queue("pull", pull);
      for (const { id, body, attempts, lease_id } of messages) {
        const request = z.union([Issue, Request]).parse(JSON.parse(body));
        const job = describe(request, id, attempts);
        // On one pull request each works on what the one before has left. Until its turn it counts as waiting.
        await inTurn(`${job.repository}#${job.number}`, () =>
          track(job, () => ("issue" in request ? answer(request.issue, attempts) : work(request, attempts))),
        );
        await queue("ack", { acks: [{ lease_id }], retries: [] });
      }
      if (!messages.length) await Bun.sleep(PAUSE);
    } catch (error) {
      logger.error("the queue, or a request from it, failed", { error });
      await Bun.sleep(6 * PAUSE);
    }
  }
}

if (import.meta.main) {
  const [repo, pr, language, comment, message] = process.argv.slice(2);
  startLog(join(STATE, "logs/server.log"));
  try {
    await using _ = await lock();
    // What an interrupted run left behind.
    await remove(join(STATE, "jobs"));
    if (repo === "issue") {
      console.log(JSON.stringify(await propose(STATE, Number(pr)), null, 2));
      process.exit(0);
    }
    if (repo) {
      const result =
        language === "apply"
          ? await accept(STATE, repo, Number(pr), Number(comment), message)
          : language === "repair"
            ? await repair(STATE, repo, Number(pr))
            : language === "merge"
              ? await merge(STATE, repo, Number(pr))
              : await review(STATE, repo, Number(pr), { language: Language.parse(language ?? "en"), message: comment });
      console.log(JSON.stringify(result, null, 2));
      process.exit(0);
    }
    await serve();
  } catch (error) {
    logger.error("the server stops", { error });
    process.exit(1);
  }
}
