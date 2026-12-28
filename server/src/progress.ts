// What the server is doing, for its log and for the dashboard of the worker.
//
// The dashboard is public. Steps and outcomes say nothing that GitHub does not show as well; errors
// may show this machine, and go to the log only.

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

/** What the worker takes at `/status`, as JSON. */
export interface Status {
  /** When the server was started. */
  since: number;
  current: (Job & { steps: { name: string; since: number }[] }) | null;
  /** The last jobs that ended, so that nothing is lost if one report is. */
  recent: (Job & Ended & { finished: number })[];
}

const RECENT = 10;

const status: Status = { since: Date.now(), current: null, recent: [] };
let changed = () => {};

export const currentStatus = (): Status => status;

/** Have `report` called whenever the status changes. It must not throw. */
export function onChange(report: () => void) {
  changed = report;
}

/** Say what is done from now on. Outside `track` it is only logged. */
export function step(name: string) {
  logger.info("{step}", { step: name });
  if (!status.current) return;
  status.current.steps.push({ name, since: Date.now() });
  changed();
}

/** Say so while something else is waited for, and then go back to the step before. */
export async function during<T>(name: string, wait: Promise<T>): Promise<T> {
  const before = status.current?.steps.at(-1)?.name;
  step(name);
  const result = await wait;
  if (before) step(before);
  return result;
}

/** Do a job. If it throws, it has not ended: its request comes again. What is logged meanwhile says which job it is about. */
export async function track(job: Omit<Job, "started">, work: () => Promise<Ended>): Promise<void> {
  const started = { ...job, started: Date.now() };
  const { id, ...about } = job;
  await withContext({ job: id, ...about }, async () => {
    logger.info("{kind} {repository}#{number}: started", about);
    status.current = { ...started, steps: [] };
    changed();
    try {
      const ended = await work();
      const seconds = Math.round((Date.now() - started.started) / 1000);
      logger[ended.result === "failed" ? "warn" : "info"]("{kind} {repository}#{number}: {result}: {text}", { ...about, ...ended, seconds });
      status.recent = [...status.recent, { ...started, ...ended, finished: Date.now() }].slice(-RECENT);
    } finally {
      status.current = null;
      changed();
    }
  });
}
