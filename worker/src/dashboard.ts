// What the dashboard shows: the requests that were put in the queue, and what the server says of them.

import { DurableObject } from "cloudflare:workers";

/** A request that was put in the queue. */
export interface Asked {
  id: string;
  kind: "review" | "apply" | "repair" | "merge" | "directions";
  repository: string;
  /** Of the pull request, or of the issue. */
  number: number;
  title: string;
}

/** What the server says of a request. Times are in milliseconds since 1970. */
type Taken = Omit<Asked, "title"> & { attempt: number; started: number };
type Ended = Taken & { finished: number; result: "done" | "skipped" | "failed"; text: string };

type Running = Taken & { steps: { name: string; since: number }[] };

/** What the server posts to `/status`, as JSON, whenever it changes and every minute. */
export interface Status {
  since: number;
  running?: Running[];
  /** Instead of `running`, from a server that is not up to date: it is not deployed together with the worker. */
  current?: Running | null;
  recent: Ended[];
}

type Job = Omit<Asked, "title"> & { title?: string; asked?: number } & Partial<Omit<Ended, keyof Asked>>;

interface State {
  /** When the server was last heard of, and since when it runs. */
  server: { seen: number; since: number } | null;
  running: Running[];
  jobs: Job[];
}

/** A review that waits until Lean can be used on its pull request, which takes another commit than `head`. */
export interface Held {
  repository: string;
  number: number;
  head: string;
  language: "en" | "ja";
  /** The comment that asked for it, if one did, and what it said besides. */
  comment?: number;
  message: string;
}

const place = ({ repository, number }: Pick<Held, "repository" | "number">) => `held:${repository}#${number}`;

const KEPT = 50;
/** The queue forgets a request after four days. */
const FORGOTTEN = 4 * 24 * 60 * 60 * 1000;

export class Dashboard extends DurableObject {
  async ask(asked: Asked): Promise<void> {
    const state = await this.load();
    merge(state.jobs, { ...asked, asked: Date.now() });
    await this.save(state);
  }

  async report({ since, current, running = current ? [current] : [], recent }: Status): Promise<void> {
    const state = await this.load();
    state.server = { seen: Date.now(), since };
    state.running = running;
    for (const job of recent) merge(state.jobs, job);
    for (const { steps: _, ...job } of running) merge(state.jobs, job);
    await this.save(state);
  }

  /** Keep a review for later, in place of one that waits for the same pull request. The page does not show it. */
  async hold(review: Held): Promise<void> {
    await this.ctx.storage.put(place(review), review);
  }

  async held(repository: string): Promise<Held[]> {
    return [...(await this.ctx.storage.list<Held>({ prefix: `held:${repository}#` })).values()];
  }

  /** Whether it was still there: of several that want to go on with it, only one may. */
  async release(review: Pick<Held, "repository" | "number">): Promise<boolean> {
    return this.ctx.storage.delete(place(review));
  }

  /** What the page asks for. What the server does not do and has not ended is waiting. */
  async state() {
    const { server, running, jobs } = await this.load();
    const others = jobs.filter((job) => !isAmong(running, job));
    return {
      now: Date.now(),
      server,
      running: running.map((job) => ({ ...jobs.find(({ id }) => id === job.id), ...job })),
      waiting: others.filter(({ finished }) => !finished).sort((a, b) => time(a) - time(b)),
      finished: others.filter(({ finished }) => finished).sort((a, b) => time(b) - time(a)),
    };
  }

  private async load(): Promise<State> {
    return { server: null, running: [], jobs: [], ...(await this.ctx.storage.get<State>("state")) };
  }

  private async save(state: State): Promise<void> {
    const old = Date.now() - FORGOTTEN;
    const ended = state.jobs.filter(({ finished }) => finished).sort((a, b) => time(b) - time(a));
    const open = state.jobs.filter((job) => !job.finished && (isAmong(state.running, job) || time(job) > old));
    await this.ctx.storage.put("state", { ...state, jobs: [...open, ...ended.slice(0, KEPT)] });
  }
}

const isAmong = (jobs: { id: string }[], job: { id: string }) => jobs.some(({ id }) => id === job.id);

/** The last thing that happened to a job. */
const time = ({ asked, started, finished }: Job) => finished ?? started ?? asked ?? 0;

/** The worker and the server each know a part of a job, and either may be the first to tell. */
function merge(jobs: Job[], job: Job) {
  const known = jobs.find(({ id }) => id === job.id);
  if (known) Object.assign(known, job);
  else jobs.push(job);
}
