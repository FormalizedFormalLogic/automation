// The models behind the review. An adapter takes a prompt, the schema of the answer, the settings of
// the model and what it may see, and returns the answer. Nothing outside this file depends on which
// model it is.

import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { getLogger } from "@logtape/logtape";
import { z } from "zod";
import { run, sandbox, TimeoutError } from "./sandbox.ts";

const logger = getLogger("model");

export class ModelError extends Error {
  /** All that the model or its program said, for the log. */
  readonly output?: string;

  constructor(message: string, output?: string) {
    super(message);
    this.output = output;
  }
}

export interface Model {
  adapter: string;
  name?: string;
  /** Whom commits name as their author besides the App. */
  author: string;
}

/** What a model sees: the workspace, read-only, and the socket of the Lean tools if there is one. */
export interface View {
  workspace: string;
  packages: string | null;
  lean: string | null;
  timeout: number;
}

const LEAN_TOOLS = { command: "socat", args: ["-", "UNIX-CONNECT:/socket/lean"] };
const SECRETS = ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "CODEX_API_KEY"];

async function start(command: string[], prompt: string, view: View, secrets: string[], mounts: string[] = []) {
  const options = sandbox(
    [
      ...["--dir", "/tmp/home", "--ro-bind", view.workspace, "/review"],
      ...(view.packages ? ["--ro-bind", view.packages, "/review/deps"] : []),
      ...(view.lean ? ["--ro-bind", view.lean, "/socket"] : []),
      ...mounts,
    ],
    "/review",
    { network: true },
  );
  const env: Record<string, string> = { HOME: "/tmp/home" };
  for (const name of secrets) if (process.env[name]) env[name] = process.env[name];
  const { code, stdout, stderr } = await run([...options, ...command], { env, stdin: prompt, timeout: view.timeout });
  if (code) throw new ModelError(`${command[0]} exited with ${code}: ${(stderr || stdout).slice(-2000)}`, stdout + stderr);
  return stdout;
}

type Adapter = (prompt: string, schema: object, model: Model, view: View) => Promise<unknown>;

const claude: Adapter = async (prompt, schema, model, view) => {
  const tools = "Read,Grep,Glob";
  const command = ["claude", "-p", "--output-format", "json", "--json-schema", JSON.stringify(schema)];
  // `--restricted` confines the file tools to the workspace, away from /proc and the login.
  command.push("--restricted", "--strict-mcp-config", "--no-session-persistence", "--tools", tools);
  command.push("--allowedTools", view.lean ? `${tools},mcp__lean` : tools);
  if (view.lean) command.push("--mcp-config", JSON.stringify({ mcpServers: { lean: LEAN_TOOLS } }));
  if (model.name) command.push("--model", model.name);
  const secrets = ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"];
  // For trying things out: a login may be mounted instead of giving a token.
  const login = join(homedir(), ".claude/.credentials.json");
  const mounts = existsSync(login) ? ["--ro-bind", login, "/tmp/home/.claude/.credentials.json"] : [];
  const output = await start(command, prompt, view, secrets, mounts);
  let answer;
  try {
    answer = JSON.parse(output);
  } catch (error) {
    throw new ModelError(`claude did not answer in JSON: ${error}`, output);
  }
  if (answer.is_error || !answer.structured_output) {
    throw new ModelError(`claude gave no answer: ${String(answer.result).slice(0, 500)}`, output);
  }
  return answer.structured_output;
};

const codex: Adapter = async (prompt, schema, model, view) => {
  // Codex reads through a shell, so unlike Claude it can reach its own key inside the sandbox: give
  // it one with a low limit. The login of a person will not do, since it brings the tools of their
  // account along. The outer sandbox takes the place of its own.
  if (!process.env.CODEX_API_KEY) throw new ModelError("CODEX_API_KEY is not set");
  const exchange = await mkdtemp(join(tmpdir(), "codex-"));
  try {
    await Bun.write(join(exchange, "schema.json"), JSON.stringify(schema));
    const command = ["codex", "exec", "--ephemeral", "--ignore-user-config", "--ignore-rules"];
    command.push("--skip-git-repo-check", "--sandbox", "danger-full-access");
    command.push("-c", "shell_environment_policy.inherit=none", "-c", 'web_search="disabled"');
    command.push("-c", "features.apps=false");
    if (view.lean) {
      command.push("-c", `mcp_servers.lean.command=${JSON.stringify(LEAN_TOOLS.command)}`);
      command.push("-c", `mcp_servers.lean.args=${JSON.stringify(LEAN_TOOLS.args)}`);
    }
    if (model.name) command.push("-m", model.name);
    command.push("--output-schema", "/exchange/schema.json", "-o", "/exchange/answer.json", "-");
    await start(command, prompt, view, ["CODEX_API_KEY"], ["--bind", exchange, "/exchange"]);
    return await Bun.file(join(exchange, "answer.json")).json();
  } finally {
    await rm(exchange, { recursive: true });
  }
};

const ADAPTERS: Record<string, Adapter> = { claude, codex };

/** The answer of a model. If there is none, that is logged here, and a `ModelError` thrown. */
export async function ask<T>(model: Model, prompt: string, schema: z.ZodType<T>, view: View): Promise<T> {
  const started = Date.now();
  const about = () => ({ adapter: model.adapter, model: model.name, seconds: Math.round((Date.now() - started) / 1000) });
  let given: unknown;
  try {
    const adapter = ADAPTERS[model.adapter];
    if (!adapter) throw new ModelError(`there is no adapter ${model.adapter}`);
    const { $schema: _, ...shape } = z.toJSONSchema(schema);
    given = await adapter(prompt, shape, model, view);
    const answer = schema.parse(given);
    const text = JSON.stringify(answer);
    if (SECRETS.some((name) => process.env[name] && text.includes(process.env[name]))) {
      throw new ModelError("the answer contains a credential");
    }
    logger.info("{adapter} answered", about());
    return answer;
  } catch (thrown) {
    let error = thrown;
    if (error instanceof TimeoutError) error = new ModelError(error.message, error.output);
    else if (error instanceof SyntaxError || error instanceof z.ZodError) {
      error = new ModelError(error.message, given === undefined ? undefined : JSON.stringify(given));
    }
    if (error instanceof ModelError) logger.warn("{adapter} failed: {reason}", { ...about(), reason: error.message.trim(), output: error.output });
    throw error;
  }
}
