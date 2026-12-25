// The server behind the reviews.
//
//   ffl-reviewbot                     take requests from the queue, one at a time, for ever
//   ffl-reviewbot OWNER/NAME N [ja]   review one pull request and print it, posting nothing
//
// It needs no access to GitHub beyond what is public: the worker posts what it hands over.

import { join } from "node:path";
import { sign } from "@octokit/webhooks-methods";
import { z } from "zod";
import { remove } from "./lean.ts";
import { log, Refused, review } from "./review.ts";
import { PATH } from "./sandbox.ts";
import settings from "./settings.ts";
import { Language, type Review } from "./text.ts";

/** What the worker puts in the queue, as JSON. */
const Request = z.object({ repository: z.string(), pr: z.int().positive(), language: Language });
type Request = z.infer<typeof Request>;

/** What the worker takes at `/results`, as JSON, signed the way GitHub signs its webhooks. */
interface Result {
  repository: string;
  pr: number;
  outcome: { review: Review } | { failure: string };
}

const STATE = "/state";
const PAUSE = 10_000;

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/**
 * One review at a time: the machine has no room for more, and they share the toolchains. The lock is
 * held by the returned process, which ends with this one.
 */
async function lock() {
  const holder = Bun.spawn(["flock", "-n", join(STATE, "lock"), "sh", "-c", "echo held; exec cat"], {
    env: { PATH },
    stdin: "pipe",
    stdout: "pipe",
  });
  const { done } = await holder.stdout.getReader().read();
  if (done) throw new Error("another review is running");
  return holder;
}

async function post(url: string, body: string, headers: Record<string, string>): Promise<Response> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body,
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  return response;
}

interface Message {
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

async function handOver(result: Result): Promise<void> {
  const body = JSON.stringify(result);
  const headers = { "X-Signature-256": await sign(setting("RESULTS_SECRET"), body) };
  for (const wait of [5, 20, 80, 0]) {
    try {
      await post(`${settings.worker}/results`, body, headers);
      return;
    } catch (error) {
      log(`handing over failed: ${error}`);
      await Bun.sleep(wait * 1000);
    }
  }
}

async function work({ repository, pr, language }: Request, attempts: number): Promise<void> {
  let outcome: Result["outcome"];
  try {
    if (attempts > 2) throw new Refused("it was interrupted twice");
    outcome = { review: await review(STATE, `${settings.owner}/${repository}`, pr, language) };
  } catch (error) {
    // The details of anything unexpected may show this machine, so they stay in its log.
    if (!(error instanceof Refused)) console.error(error);
    outcome = { failure: error instanceof Refused ? error.message : "something went wrong" };
  }
  await handOver({ repository, pr, outcome });
}

async function serve(): Promise<never> {
  // One review may take its whole time limit and some more; until then nobody else gets the request.
  const pull = { batch_size: 1, visibility_timeout_ms: settings.limits.job * 2 * 1000 };
  setting("RESULTS_SECRET");
  log("waiting for requests");
  while (true) {
    try {
      const messages = await queue("pull", pull);
      for (const { body, attempts, lease_id } of messages) {
        await work(Request.parse(JSON.parse(body)), attempts);
        await queue("ack", { acks: [{ lease_id }], retries: [] });
      }
      if (!messages.length) await Bun.sleep(PAUSE);
    } catch (error) {
      log(`the queue: ${error}`);
      await Bun.sleep(6 * PAUSE);
    }
  }
}

if (import.meta.main) {
  const [repo, pr, language] = process.argv.slice(2);
  try {
    await using _ = await lock();
    // What an interrupted run left behind.
    await remove(join(STATE, "jobs"));
    if (repo) {
      const result = await review(STATE, repo, Number(pr), Language.parse(language ?? "en"));
      console.log(JSON.stringify(result, null, 2));
      process.exit(0);
    }
    await serve();
  } catch (error) {
    log(String(error));
    process.exit(1);
  }
}
