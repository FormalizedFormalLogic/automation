// What the server is doing, for its log and for the dashboard of the worker.
//
// The dashboard is public. Steps and outcomes say nothing that GitHub does not show as well; errors
// may show this machine, and go to the log only.

import { AsyncLocalStorage } from "node:async_hooks";
import { getLogger, withContext } from "@logtape/logtape";

const logger = getLogger("job");

/** One request from the queue. Times are in milliseconds since 1970. */
export interface Job {
  /** The same when the request is delivered again. */
  id: string;
  kind: "review" | "apply" | "repair" | "merge" | "directions";
  repository: string;
  /** Of the pull request, or of the issue. */
  number: number;
  attempt: number;
  started: number;
}

/** How a job ended. */
export interface Ended {
  result: "done" | "skipped" | "failed";
  text: string;
}

type Running = Job & { steps: { name: string; since: number }[] };

/** What the worker takes at `/status`, as JSON. */
export interface Status {
  /** When the server was started. */
  since: number;
  running: Running[];
  /** The last jobs that ended, so that nothing is lost if one report is. */
  recent: (Job & Ended & { finished: number })[];
}

const RECENT = 10;

const status: Status = { since: Date.now(), running: [], recent: [] };
let changed = () => {};

/** The job that the code running now belongs to, and how long it has waited for others, in milliseconds. */
const own = new AsyncLocalStorage<{ job: Running; waited: number }>();

export const currentStatus = (): Status => status;

/** Have `report` called whenever the status changes. It must not throw. */
export function onChange(report: () => void) {
  changed = report;
}

/** Say what is done from now on. Outside `track` it is only logged. */
export function step(name: string) {
  logger.info("{step}", { step: name });
  const job = own.getStore()?.job;
  if (!job) return;
  job.steps.push({ name, since: Date.now() });
  changed();
}

/** Say so while something else is waited for, and then go back to the step before. */
export async function during<T>(name: string, wait: Promise<T>): Promise<T> {
  const before = own.getStore()?.job.steps.at(-1)?.name;
  step(name);
  const result = await wait;
  if (before) step(before);
  return result;
}

/** The same for waiting until another job is done with something. For `clock` no time passes meanwhile. */
export async function waiting<T>(name: string, wait: Promise<T>): Promise<T> {
  const since = Date.now();
  const result = await during(name, wait);
  const store = own.getStore();
  if (store) store.waited += Date.now() - since;
  return result;
}

/** The time in milliseconds, for the limits of a job: it stands still while the job waits for another. */
export const clock = () => Date.now() - (own.getStore()?.waited ?? 0);

/** Do a job. If it throws, it has not ended: its request comes again. What is logged meanwhile says which job it is about. */
export async function track(job: Omit<Job, "started">, work: () => Promise<Ended>): Promise<void> {
  const started = { ...job, started: Date.now() };
  const running = { ...started, steps: [] };
  const { id, ...about } = job;
  await withContext({ job: id, ...about }, async () => {
    logger.info("{kind}: started", about);
    status.running = [...status.running, running];
    changed();
    try {
      const ended = await own.run({ job: running, waited: 0 }, work);
      const seconds = Math.round((Date.now() - started.started) / 1000);
      logger[ended.result === "failed" ? "warn" : "info"]("{kind}: {result}: {text}", { ...about, ...ended, seconds });
      status.recent = [...status.recent, { ...started, ...ended, finished: Date.now() }].slice(-RECENT);
    } finally {
      status.running = status.running.filter((one) => one !== running);
      changed();
    }
  });
}
