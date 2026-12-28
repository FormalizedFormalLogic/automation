// Lean on a pull request.
//
// Each review clones the project and prepares it at the commit the pull request starts from. That
// code is already on main, so it may use the network, to fetch dependencies and caches. From then on
// the clone holds code anybody may have written, which Lean runs while it compiles: it gets no
// network and no credentials. Candidate changes and the Lean tools work on a throwaway view of the
// clone, so they start from the same state every time.

import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { getLogger } from "@logtape/logtape";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Refused } from "./evidence.ts";
import { during, waiting } from "./progress.ts";
import { PATH, run, sandbox, TimeoutError } from "./sandbox.ts";
import settings from "./settings.ts";
import { inTurn } from "./turns.ts";

const logger = getLogger("lean");

/** Lean, or git, rejected something. The message says why. */
export class LeanError extends Error {
  /** All it said, if the message leaves something out. */
  output?: string;
}

export interface Limits {
  build: number;
  check: number;
  /** How long to wait before trying again what the machine had no room for, and how much time to lose that way in all. */
  pause: number;
  patience: number;
}

/**
 * How often the kernel killed a process of this container for want of memory, and how often because
 * the container was at its own limit. Otherwise it was the machine that had none left.
 */
async function kills(): Promise<{ all: number; own: number }> {
  const events = await readFile("/sys/fs/cgroup/memory.events", "utf8");
  const count = (name: string) => Number(events.match(new RegExp(`^${name} (\\d+)$`, "m"))![1]);
  return { all: count("oom_kill"), own: count("oom") };
}

/** What is left to the rest of the machine, what compiling one module takes, and what the Lean tools of a model take, in bytes. */
const RESERVE = 8 * 2 ** 30;
const MODULE = 2 * 2 ** 30;
const TOOLS = 5 * 2 ** 30;

/**
 * How many modules to compile at once: as many as there are cores, if there is memory for them now, both
 * on the machine and below the limit of this container. Files that the kernel keeps in memory count as free.
 * The models of all other jobs may begin to use their tools meanwhile.
 */
async function parallelism(): Promise<number> {
  const [machine, limit, current, stat] = await Promise.all(
    ["/proc/meminfo", ...["max", "current", "stat"].map((name) => `/sys/fs/cgroup/memory.${name}`)].map((path) => readFile(path, "utf8")),
  );
  const count = (text: string, name: string) => Number(text.match(new RegExp(`^${name}:? +(\\d+)`, "m"))![1]);
  const cached = count(stat!, "active_file") + count(stat!, "inactive_file");
  const own = limit!.trim() === "max" ? Infinity : Number(limit) - Number(current) + cached;
  const free = Math.min(count(machine!, "MemAvailable") * 1024 - RESERVE, own) - TOOLS * (settings.parallel - 1);
  return Math.max(1, Math.min(availableParallelism(), Math.floor(free / MODULE)));
}

export const FORBIDDEN =
  /\b(sorry|admit|axiom|native_decide|unsafe|implemented_by|extern|macro(_rules)?|syntax|elab(_rules)?|run_\w+|initialize|set_option|skipKernelTC|addDecl\w*|ofReduceBool)\b|#eval|#exit/;

/** If memory runs out, the kernel ends what this starts before any build. */
const EXPENDABLE = ["sh", "-c", 'echo 1000 > /proc/self/oom_score_adj; exec "$@"', "sh"];

/** What serves the Lean tools, without those that search on the network or build the project. */
const LEAN_TOOLS =
  "exec lean-lsp-mcp --lean-project-path /work --disable-tools " +
  "lean_build,lean_leansearch,lean_loogle,lean_leanfinder,lean_state_search,lean_hammer_premise";

/** The files are put in place inside the sandbox, where a link left by the project leads nowhere. */
const AUDIT = `\
library=$1
shift
cp -r /changes/. .
if [ $# -gt 0 ]; then rm -f -- "$@"; fi
lake build "$library" --wfail
cp "$library.lean" /tmp/root
just mk-all >/dev/null 2>&1 || true
if ! diff -u /tmp/root "$library.lean"; then
  cp /tmp/root "$library.lean"
  echo "error: $library.lean does not import exactly the modules there are; the difference is above"
  exit 1
fi
# Without Forgive, a sorry is still a warning, which has failed the build above.
[ -d .lake/packages/Forgive ] || exit 0
lake exe forgive "$library" --json /tmp/forgive.json
python3 -I -c 'import json; exit("sorryAx" in json.load(open("/tmp/forgive.json"))["axiomsUsed"] and "error: sorry is used")'`;

function quiet(output: string): string {
  const noise = ["trace: ", "✔ ", "ℹ "];
  const lines = output.split("\n").filter((line) => !noise.some((mark) => line.startsWith(mark)));
  return lines.join("\n").trim();
}

const shorten = (output: string) => quiet(output).slice(-6000);

export async function git(args: string[], env: Record<string, string> = {}): Promise<string> {
  const { code, stdout, stderr } = await run(["git", ...args], { env, timeout: 600 });
  if (code) throw new LeanError(shorten(stdout + stderr));
  return stdout;
}

export async function remove(path: string): Promise<void> {
  // The code of a pull request may have made directories that not even their owner can enter.
  await run(["chmod", "-R", "u+rwX", path], { timeout: 600 });
  await run(["rm", "-rf", path], { timeout: 600 });
}

/** The files that decide what is fetched and built besides the project itself. */
export const PINS = ["lake-manifest.json", "lean-toolchain", "lakefile.toml", "lakefile.lean"];

interface Options {
  timeout: number;
  stdin?: string;
  trusted?: boolean;
  known?: boolean;
  args?: string[];
}

/** The clone of a project for one review. */
export class Project {
  readonly library: string;
  readonly path: string;
  private readonly elan: string;
  private readonly repo: string;
  private readonly job: string;
  private readonly limits: Limits;
  /** The time lost to the machine so far, in milliseconds. */
  private lost = 0;

  /** Toolchains are kept in `state`; everything else goes to `job` and ends with the review. */
  constructor(state: string, repo: string, job: string, limits: Limits) {
    this.library = repo.split("/")[1]!;
    this.path = join(job, "project");
    this.elan = join(state, "elan");
    this.repo = repo;
    this.job = job;
    this.limits = limits;
  }

  /** Not to be used once the pull request has been built, which may have changed what git runs. */
  async git(...args: string[]): Promise<string> {
    return (await git(["-C", this.path, ...args])).trim();
  }

  /** Clone the project with a pull request, and return the commit of main that starts from. */
  async clone(pr: number, head: string): Promise<string> {
    await mkdir(this.job, { recursive: true });
    await mkdir(this.elan, { recursive: true });
    await git(["clone", "--quiet", `https://github.com/${this.repo}`, this.path]);
    await this.git("fetch", "--quiet", "origin", `pull/${pr}/head`);
    return this.git("merge-base", "origin/HEAD", head);
  }

  /** Clone the project and build the commit of main the pull request starts from, which is returned. */
  async prepare(pr: number, head: string): Promise<string> {
    const base = await this.clone(pr, head);
    await this.buildTrusted(base);
    return base;
  }

  /** Build a commit that is on main, with the network. */
  async buildTrusted(commit: string): Promise<void> {
    await this.git("checkout", "--quiet", "--detach", commit);
    const place = this.place(["--bind", this.path, "/work"], true);
    const build = () => this.run("building main", place, 'just cache\nlake build "$1"', { timeout: this.limits.build, trusted: true, known: true });
    try {
      await build();
    } catch (error) {
      if (!(error instanceof LeanError)) throw error;
      // It has passed its checks, so this is usually a download that failed. What was built until then is kept.
      logger.warn("main does not build, trying again");
      await build();
    }
  }

  /**
   * Build the pull request, or throw `LeanError` if that is its own fault. Its checks build it too, on
   * smaller machines, so running out of memory or time is taken for a fault of this one.
   */
  async build(base: string, head: string): Promise<void> {
    if (await this.git("diff", "--name-only", base, head, "--", ...PINS)) {
      throw new LeanError("the pull request changes the dependencies");
    }
    await this.git("checkout", "--quiet", "--detach", head);
    const place = this.place(["--bind", this.path, "/work"]);
    await this.run("building the pull request", place, 'lake build "$1" --wfail', { timeout: this.limits.build, known: true });
  }

  /** Fetch the dependencies that the commit checked out pins, with their caches. Compiles nothing of the project. */
  async fetchDependencies(): Promise<void> {
    const place = this.place(["--bind", this.path, "/work"], true);
    await this.run("fetching the dependencies", place, "just cache", { timeout: this.limits.build, trusted: true, known: true });
  }

  /** Build modules of the dependencies, and the programs of theirs that `audit` runs. */
  async buildDependencies(modules: string[]): Promise<void> {
    const place = this.place(["--bind", this.path, "/work"], true);
    const forgive = existsSync(join(this.path, ".lake/packages/Forgive")) ? ["@Forgive/forgive"] : [];
    const targets = ["@mathlib/mk_all", ...forgive, ...modules.map((name) => `+${name}`)];
    await this.run("building the dependencies", place, 'shift\nlake build "$@"', { timeout: this.limits.build, trusted: true, known: true, args: targets });
  }

  /**
   * Do what CI does, on the project with the files in the directory `changes` put into it and the
   * `deleted` ones gone. They stay that way, so that the next time only the rest is built.
   */
  async audit(changes: string, deleted: string[]): Promise<void> {
    await mkdir(changes, { recursive: true });
    const place = this.place(["--bind", this.path, "/work", "--ro-bind", changes, "/changes"]);
    await this.run("building the project and checking it like CI", place, AUDIT, { timeout: this.limits.build, args: deleted });
  }

  /**
   * Build the project with the given files replaced, and compile a demonstration against it.
   * Throws `LeanError` if anything fails.
   */
  async check(name: string, sources: Map<string, string>, demonstration: string | null): Promise<void> {
    const word = demonstration?.match(FORBIDDEN);
    if (word) throw new LeanError(`the demonstration uses \`${word[0]}\``);
    const replaced: string[] = [];
    for (const [path, text] of sources) {
      const file = join(this.job, name, path);
      await Bun.write(file, text);
      replaced.push("--ro-bind", file, `/work/${path}`);
    }
    const steps: string[] = [];
    if (sources.size) steps.push('lake build "$1" --wfail');
    if (demonstration) steps.push("lake env lean -DwarningAsError=true --stdin");
    const complete = demonstration?.includes("import ");
    const stdin = complete ? demonstration! : `import ${this.library}\n\n${demonstration}`;
    await this.run("checking a change", this.view(replaced), steps.join("\n"), { timeout: this.limits.check, stdin });
  }

  /** Offer the Lean tools on a socket, whose directory is given to `use`, for as long as it takes. */
  async explore<T>(name: string, use: (socket: string) => Promise<T>): Promise<T> {
    const directory = join(this.job, name);
    await mkdir(directory, { recursive: true });
    const place = this.view(["--bind", directory, "/socket"]);
    const server = Bun.spawn([...EXPENDABLE, ...place, "socat", "UNIX-LISTEN:/socket/lean,fork", "SYSTEM:$SERVER"], {
      env: { PATH, HOME: "/tmp", SERVER: LEAN_TOOLS, ...(await leanEnv(false)) },
      stdio: ["ignore", "ignore", "ignore"],
    });
    try {
      // A model does without tools that do not work, and says nothing.
      await tryTools(join(directory, "lean"));
      return await use(directory);
    } finally {
      server.kill("SIGKILL");
      await server.exited;
    }
  }

  async clean(): Promise<void> {
    await remove(this.job);
  }

  /** A sandbox on the clone as it is, in which every change is forgotten at the end. */
  private view(mounts: string[]): string[] {
    return this.place(["--overlay-src", this.path, "--tmp-overlay", "/work", ...mounts]);
  }

  private place(mounts: string[], trusted = false): string[] {
    const elan = [trusted ? "--bind" : "--ro-bind", this.elan, "/elan"];
    return sandbox([...elan, ...mounts], "/work", { network: trusted });
  }

  /**
   * Run a script in a sandbox, or throw `LeanError`. If it failed for want of room on the machine, wait
   * and run it again; what it built until then is kept. What is `known` to build elsewhere is also run
   * again if it used up the memory of the container or its time: anything else may do that by itself.
   * The log calls it `what`, and has all it said if it failed.
   *
   * Only one script runs at a time, of all jobs: the machine has no room for more, and those that are
   * `trusted` write to the toolchains and the cache that all share. The others also wait while this one
   * waits for room, which they would not find either.
   */
  private run(what: string, place: string[], script: string, options: Options): Promise<void> {
    return inTurn("lean", () => this.runNow(what, place, script, options), (before) => waiting("waiting for another build", before));
  }

  private async runNow(what: string, place: string[], script: string, { timeout, stdin = "", trusted = false, known = false, args = [] }: Options): Promise<void> {
    const command = [...place, "bash", "-euo", "pipefail", "-c", script, "bash", this.library, ...args];
    while (true) {
      const started = Date.now();
      const before = await kills();
      let failure: LeanError;
      let crowded: boolean;
      const seconds = () => Math.round((Date.now() - started) / 1000);
      try {
        const { code, stdout, stderr } = await run(command, { env: await leanEnv(trusted), stdin, timeout });
        if (!code) {
          logger.info("{what}: succeeded", { what, seconds: seconds() });
          return;
        }
        failure = Object.assign(new LeanError(shorten(stdout + stderr)), { output: quiet(stdout + stderr) });
        logger.warn("{what}: failed with exit code {code}", { what, code, seconds: seconds(), output: failure.output });
        const after = await kills();
        crowded = after.all > before.all && (known || after.own === before.own);
      } catch (error) {
        if (!(error instanceof TimeoutError)) throw error;
        failure = new LeanError(error.message);
        logger.warn("{what}: {reason}", { what, reason: error.message, seconds: seconds(), output: quiet(error.output) });
        crowded = known;
      }
      if (!crowded) throw failure;
      logger.warn("{what}: there was no room on the machine", { what });
      this.lost += Date.now() - started + this.limits.pause * 1000;
      if (this.lost > this.limits.patience * 1000) {
        throw new Refused("the machine that builds it was short of memory or time for too long");
      }
      await during("waiting for room on the machine", Bun.sleep(this.limits.pause * 1000));
    }
  }
}

async function leanEnv(trusted: boolean): Promise<Record<string, string>> {
  // Lake's artifact cache is kept with the toolchains, so only code from main may fill it. What it
  // holds is copied into the clone, so that nothing later depends on it.
  return {
    LEAN_NUM_THREADS: String(await parallelism()),
    ELAN_HOME: "/elan",
    LAKE_ARTIFACT_CACHE: String(trusted),
    LAKE_RESTORE_ARTIFACTS: "true",
    LAKE_NO_CACHE: "true",
  };
}

async function tryTools(socket: string): Promise<void> {
  for (let i = 0; i < 100 && !existsSync(socket); i++) await Bun.sleep(100);
  const client = new Client({ name: "ffl-reviewbot", version: "1" });
  const transport = new StdioClientTransport({ command: "socat", args: ["-", `UNIX-CONNECT:${socket}`], env: { PATH } });
  try {
    await client.connect(transport);
    const result = await client.callTool({ name: "lean_run_code", arguments: { code: "#eval 6 * 7" } });
    if (result.isError || !JSON.stringify(result.content).includes("42")) throw new Error(JSON.stringify(result));
  } catch (error) {
    throw new LeanError("the Lean tools do not work", { cause: error });
  } finally {
    await client.close();
  }
}
