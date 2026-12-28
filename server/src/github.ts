// GitHub, which the server only reads. Without a token it takes 60 requests an hour, which a few reviews use up.

import { getLogger } from "@logtape/logtape";
import { throttling } from "@octokit/plugin-throttling";
import { Octokit } from "@octokit/rest";
import { sign } from "@octokit/webhooks-methods";
import settings from "./settings.ts";

const logger = getLogger("github");

interface Held {
  token: string;
  until: number;
}

/** How long before a token runs out another one is asked for. */
const EARLY = 10 * 60_000;

let held: Held | null = null;
let asking: Promise<Held> | null = null;

/** A token of the App from the worker, which alone holds its key. It can only read, and lasts an hour. */
async function ask(secret: string): Promise<Held> {
  for (let attempt = 0; ; attempt++) {
    try {
      const body = JSON.stringify({ token: Date.now() });
      const response = await fetch(`${settings.worker}/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Signature-256": await sign(secret, body) },
        body,
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) throw new Error(`the worker answered ${response.status} when asked for a token`);
      const { token, expiresAt } = (await response.json()) as { token: string; expiresAt: string };
      return { token, until: Date.parse(expiresAt) };
    } catch (error) {
      if (attempt === 2) throw error;
      logger.warn("no token from the worker", { error });
      await Bun.sleep(5000 * 4 ** attempt);
    }
  }
}

/** Where there is nothing to sign the request for a token with, as when trying a review, `GH_TOKEN` or none. */
async function current(): Promise<string | undefined> {
  const secret = process.env.RESULTS_SECRET;
  if (!secret) return process.env.GH_TOKEN;
  if (!held || Date.now() > held.until - EARLY) held = await (asking ??= ask(secret).finally(() => (asking = null)));
  return held.token;
}

/** Each attempt gets the token anew, since one that follows a long wait may need another. */
function authorized({ hook }: Pick<Octokit, "hook">) {
  hook.wrap("request", async (request, options) => {
    const token = await current();
    if (token) options.headers.authorization = `token ${token}`;
    return request(options);
  });
}

/** Wait until GitHub takes requests again, rather than fail, but not more than twice for one request. */
function waitOut(seconds: number, { url }: { url?: string }, _: unknown, retries: number): boolean {
  logger.warn("GitHub limits the requests to {url} for {seconds}s", { url, seconds });
  return retries < 2;
}

// The later of the two is around the earlier one: a request is tried again with all of `authorized`.
const GitHub = Octokit.plugin(authorized, throttling);
export const github = new GitHub({ throttle: { onRateLimit: waitOut, onSecondaryRateLimit: waitOut } });
