// Lean on a pull request.
//
// A project is kept built at the tip of its main branch. A pull request is built in layers on top of
// it, each a copy-on-write view of the one below:
//
//   main  <-  the commit the pull request starts from  <-  its head  <-  one candidate change
//
// The first two hold code that is already on main and may use the network, to fetch dependencies and
// caches. Everything above holds code anybody may have written, which Lean runs while it compiles: it
// gets no network, no credentials and no way to write outside its own layer.

import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { PATH, run, sandbox, TimeoutError } from "./sandbox.ts";

/** Lean, or git, rejected something. The message says why. */
export class LeanError extends Error {}

export interface Limits {
  build: number;
  check: number;
}

export const FORBIDDEN =
  /\b(sorry|admit|axiom|native_decide|unsafe|implemented_by|extern|macro(_rules)?|syntax|elab(_rules)?|run_\w+|initialize|set_option|skipKernelTC|addDecl\w*|ofReduceBool)\b|#eval|#exit/;

/** What serves the Lean tools, without those that search on the network or build the project. */
const LEAN_TOOLS =
  "exec lean-lsp-mcp --lean-project-path /work --disable-tools " +
  "lean_build,lean_leansearch,lean_loogle,lean_leanfinder,lean_state_search,lean_hammer_premise";

const PREPARE = 'just cache\nlake build "$1"';

function shorten(output: string): string {
  const noise = ["trace: ", "✔ ", "ℹ "];
  const lines = output.split("\n").filter((line) => !noise.some((mark) => line.startsWith(mark)));
  return lines.join("\n").trim().slice(-6000);
}

export async function git(args: string[], env: Record<string, string> = {}): Promise<string> {
  const { code, stdout, stderr } = await run(["git", ...args], { env, timeout: 600 });
  if (code) throw new LeanError(shorten(stdout + stderr));
  return stdout;
}

export async function remove(path: string): Promise<void> {
  // An overlay leaves directories behind that not even their owner may read.
  await run(["chmod", "-R", "u+rwX", path], { timeout: 600 });
  await run(["rm", "-rf", path], { timeout: 600 });
}

function leanEnv(trusted: boolean): Record<string, string> {
  // Lake's artifact cache is shared by all projects, so only code from main may fill it. What it
  // holds is copied into the build directory, so that nothing above depends on it.
  return {
    ELAN_HOME: "/elan",
    LAKE_ARTIFACT_CACHE: String(trusted),
    LAKE_RESTORE_ARTIFACTS: "true",
    LAKE_NO_CACHE: "true",
  };
}

/** A view of a project in a sandbox at /work. */
class Workplace {
  private readonly state: string;
  private readonly mounts: string[];
  private readonly trusted: boolean;

  constructor(state: string, mounts: string[], trusted: boolean) {
    this.state = state;
    this.mounts = mounts;
    this.trusted = trusted;
  }

  private sandbox(...mounts: string[]): string[] {
    const elan = [this.trusted ? "--bind" : "--ro-bind", join(this.state, "elan"), "/elan"];
    return sandbox([...elan, ...this.mounts, ...mounts], "/work", { network: this.trusted });
  }

  async run(script: string, args: string[], { timeout, stdin = "" }: { timeout: number; stdin?: string }) {
    const command = [...this.sandbox(), "bash", "-euo", "pipefail", "-c", script, "bash", ...args];
    try {
      const { code, stdout, stderr } = await run(command, { env: leanEnv(this.trusted), stdin, timeout });
      if (code) throw new LeanError(shorten(stdout + stderr));
    } catch (error) {
      throw error instanceof TimeoutError ? new LeanError(error.message) : error;
    }
  }

  /** Serve the Lean tools on a socket in the given directory, for as long as `use` takes. */
  async withTools<T>(directory: string, use: () => Promise<T>): Promise<T> {
    await mkdir(directory, { recursive: true });
    const serve = ["socat", "UNIX-LISTEN:/socket/lean,fork", "SYSTEM:$SERVER"];
    const server = Bun.spawn([...this.sandbox("--bind", directory, "/socket"), ...serve], {
      env: { PATH, HOME: "/tmp", SERVER: LEAN_TOOLS, ...leanEnv(this.trusted) },
      stdio: ["ignore", "ignore", "ignore"],
    });
    try {
      // A model does without tools that do not work, and says nothing.
      await tryTools(join(directory, "lean"));
      return await use();
    } finally {
      server.kill("SIGKILL");
      await server.exited;
    }
  }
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

/** A project, and one pull request to it with fresh copies on demand. */
export class Project {
  readonly library: string;
  readonly main: string;
  private readonly state: string;
  private readonly repo: string;
  private readonly job: string;
  private readonly limits: Limits;
  private lower: string[];

  constructor(state: string, repo: string, job: string, limits: Limits) {
    this.state = state;
    this.repo = repo;
    this.job = job;
    this.limits = limits;
    this.library = repo.split("/")[1]!;
    this.main = join(state, "projects", this.library);
    this.lower = [this.main];
  }

  async git(...args: string[]): Promise<string> {
    return (await git(["-C", this.main, ...args])).trim();
  }

  /** Bring the warm copy to the tip of main. Nothing else may be using it. */
  async updateMain(): Promise<void> {
    if (!existsSync(join(this.main, ".git"))) {
      await mkdir(dirname(this.main), { recursive: true });
      await git(["clone", "--quiet", `https://github.com/${this.repo}`, this.main]);
    }
    await this.git("fetch", "--quiet", "origin");
    await this.git("checkout", "--quiet", "--force", "--detach", "origin/HEAD");
    await mkdir(join(this.state, "elan"), { recursive: true });
    const tip = await this.git("rev-parse", "HEAD");
    const done = Bun.file(join(this.main, ".git/reviewbot-built"));
    if ((await done.exists()) && (await done.text()) === tip) return;
    const place = new Workplace(this.state, ["--bind", this.main, "/work"], true);
    await place.run(PREPARE, [this.library], { timeout: 3600 });
    await done.write(tip);
  }

  /** Where a pull request starts from. */
  async fetch(pr: number, head: string): Promise<string> {
    await this.git("fetch", "--quiet", "origin", `pull/${pr}/head`);
    return this.git("merge-base", "origin/HEAD", head);
  }

  /** Build a pull request, or throw `LeanError`. */
  async build(base: string, head: string): Promise<void> {
    const pins = ["lake-manifest.json", "lean-toolchain", "lakefile.toml"];
    if (await this.git("diff", "--name-only", base, head, "--", ...pins)) {
      throw new LeanError("the pull request changes the dependencies");
    }
    const checkout = 'git checkout --quiet --force --detach "$2"\n';
    if (base !== (await this.git("rev-parse", "HEAD"))) {
      const layer = await this.layer("base", true);
      await layer.place.run(checkout + PREPARE, [this.library, base], { timeout: 3600 });
      this.lower = [layer.files, ...this.lower];
    }
    const layer = await this.layer("head");
    const build = `${checkout}lake build "$1" --wfail`;
    await layer.place.run(build, [this.library, head], { timeout: this.limits.build });
    this.lower = [layer.files, ...this.lower];
  }

  /** A fresh copy of what is built so far. What is written to `files` before use is part of it. */
  private async layer(name: string, trusted = false) {
    const path = join(this.job, "layers", name);
    const files = join(path, "files");
    const scratch = join(path, "scratch");
    await mkdir(files, { recursive: true });
    await mkdir(scratch, { recursive: true });
    const sources = this.lower.toReversed().flatMap((source) => ["--overlay-src", source]);
    const mounts = [...sources, "--overlay", files, scratch, "/work"];
    return { files, place: new Workplace(this.state, mounts, trusted) };
  }

  /**
   * Build the project with the given files replaced, and compile a demonstration against it.
   * Throws `LeanError` if anything fails.
   */
  async check(name: string, sources: Map<string, string>, demonstration: string | null): Promise<void> {
    const word = demonstration?.match(FORBIDDEN);
    if (word) throw new LeanError(`the demonstration uses \`${word[0]}\``);
    const { files, place } = await this.layer(name);
    const timeout = this.limits.check;
    if (sources.size) {
      for (const [path, text] of sources) await Bun.write(join(files, path), text);
      await place.run('lake build "$1" --wfail', [this.library], { timeout });
    }
    if (demonstration) {
      const stdin = demonstration.includes("import ")
        ? demonstration
        : `import ${this.library}\n\n${demonstration}`;
      await place.run("lake env lean -DwarningAsError=true --stdin", [], { timeout, stdin });
    }
  }

  /** Offer the Lean tools on a fresh copy, for as long as `use` takes. */
  async explore<T>(name: string, use: (socket: string) => Promise<T>): Promise<T> {
    const { place } = await this.layer(name);
    const socket = join(this.job, name);
    return place.withTools(socket, () => use(socket));
  }

  async clean(): Promise<void> {
    await remove(this.job);
  }
}
