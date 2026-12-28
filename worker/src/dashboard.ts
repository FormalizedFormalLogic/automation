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

/** What the server posts to `/status`, as JSON, whenever it changes and every minute. */
export interface Status {
  since: number;
  current: (Taken & { steps: { name: string; since: number }[] }) | null;
  recent: Ended[];
}

type Job = Omit<Asked, "title"> & { title?: string; asked?: number } & Partial<Omit<Ended, keyof Asked>>;

interface State {
  /** When the server was last heard of, and since when it runs. */
  server: { seen: number; since: number } | null;
  current: Status["current"];
  jobs: Job[];
}

const KEPT = 50;
/** The queue forgets a request after four days. */
const FORGOTTEN = 4 * 24 * 60 * 60 * 1000;

export class Dashboard extends DurableObject {
  async ask(asked: Asked): Promise<void> {
    const state = await this.load();
    merge(state.jobs, { ...asked, asked: Date.now() });
    await this.save(state);
  }

  async report({ since, current, recent }: Status): Promise<void> {
    const state = await this.load();
    state.server = { seen: Date.now(), since };
    state.current = current;
    for (const job of recent) merge(state.jobs, job);
    if (current) {
      const { steps: _, ...job } = current;
      merge(state.jobs, job);
    }
    await this.save(state);
  }

  /** What the page asks for. The server does one job at a time; what it does not do and has not ended is waiting. */
  async state() {
    const { server, current, jobs } = await this.load();
    const others = jobs.filter(({ id }) => id !== current?.id);
    return {
      now: Date.now(),
      server,
      current: current && { ...jobs.find(({ id }) => id === current.id), ...current },
      waiting: others.filter(({ finished }) => !finished).sort((a, b) => time(a) - time(b)),
      finished: others.filter(({ finished }) => finished).sort((a, b) => time(b) - time(a)),
    };
  }

  private async load(): Promise<State> {
    return (await this.ctx.storage.get<State>("state")) ?? { server: null, current: null, jobs: [] };
  }

  private async save(state: State): Promise<void> {
    const old = Date.now() - FORGOTTEN;
    const ended = state.jobs.filter(({ finished }) => finished).sort((a, b) => time(b) - time(a));
    const open = state.jobs.filter((job) => !job.finished && (job.id === state.current?.id || time(job) > old));
    await this.ctx.storage.put("state", { ...state, jobs: [...open, ...ended.slice(0, KEPT)] });
  }
}

/** The last thing that happened to a job. */
const time = ({ asked, started, finished }: Job) => finished ?? started ?? asked ?? 0;

/** The worker and the server each know a part of a job, and either may be the first to tell. */
function merge(jobs: Job[], job: Job) {
  const known = jobs.find(({ id }) => id === job.id);
  if (known) Object.assign(known, job);
  else jobs.push(job);
}
