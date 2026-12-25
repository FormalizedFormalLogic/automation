import { afterEach, spyOn, test } from "bun:test";
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync } from "node:crypto";
import worker, { command } from "../../src/worker/index.ts";

const queued: object[] = [];
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const env = {
  OWNER: "Org",
  REPOSITORIES: ["Lib"],
  APP_ID: "1",
  APP_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
  WEBHOOK_SECRET: "secret",
  RESULTS_SECRET: "other secret",
  REQUESTS: { send: async (body: string) => void queued.push(JSON.parse(body)) } as any,
};
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  queued.length = 0;
});

const payload = (changes = {}) => ({
  action: "created",
  installation: { id: 7 },
  repository: { name: "Lib", owner: { login: "Org" } },
  issue: { number: 3, state: "open", pull_request: {} },
  comment: { id: 9, body: "@ffl-automaton review", user: { login: "someone", type: "User" } },
  ...changes,
});

function fakeGitHub(permission: string, status = 200) {
  const calls: { call: string; body: any }[] = [];
  globalThis.fetch = (async (url: any, { method, body }: any) => {
    const path = String(url).replace("https://api.github.com", "");
    calls.push({ call: `${method} ${path}`, body: body && JSON.parse(body) });
    if (path.endsWith("/access_tokens")) {
      const expires_at = new Date(Date.now() + 3600_000).toISOString();
      return Response.json({ token: "t", expires_at, permissions: {} }, { status: 201 });
    }
    if (path.endsWith("/permission")) return Response.json({ permission });
    if (path.endsWith("/installation")) return Response.json({ id: 7 });
    return Response.json({}, { status });
  }) as any;
  return calls;
}

function deliver(data: object, { secret = "secret", event = "issue_comment" } = {}) {
  const body = JSON.stringify(data);
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const headers = { "X-GitHub-Delivery": "1", "X-GitHub-Event": event, "X-Hub-Signature-256": signature };
  return worker.fetch(new Request("https://x/", { method: "POST", body, headers }) as any, env);
}

test("a command stands alone on its line", () => {
  const english = { name: "review", language: "en" };
  assert.deepEqual(command("Thanks.\r\n@ffl-automaton review\r\n"), english);
  assert.deepEqual(command("@ffl-automaton review en"), english);
  assert.deepEqual(command("@ffl-automaton review ja"), { name: "review", language: "ja" });
  assert.equal(command("@ffl-automaton review please"), null);
  assert.equal(command("> @ffl-automaton review"), null);
  assert.equal(command("write @ffl-automaton review to start"), null);
  assert.equal(command("```\n@ffl-automaton review\n```"), null);
});

function handOver(result: object, secret = "other secret") {
  const body = JSON.stringify(result);
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const headers = { "X-Signature-256": signature };
  return worker.fetch(new Request("https://x/results", { method: "POST", body, headers }) as any, env);
}

test("queues a request of a writer, with a narrow token", async () => {
  const calls = fakeGitHub("write");
  assert.equal((await deliver(payload())).status, 200);
  assert.deepEqual(queued, [{ repository: "Lib", pr: 3, language: "en" }]);
  assert.ok(calls.some(({ call }) => call === "POST /repos/Org/Lib/issues/comments/9/reactions"));
  const tokens = calls.filter(({ call }) => call.endsWith("/access_tokens")).map(({ body }) => body);
  assert.deepEqual(tokens, [{ repositories: ["Lib"], permissions: { pull_requests: "write" } }]);
});

test("does nothing for a reader", async () => {
  fakeGitHub("read");
  assert.equal((await deliver(payload())).status, 200);
  assert.deepEqual(queued, []);
});

test("reports a failure to GitHub", async () => {
  spyOn(console, "error").mockImplementation(() => {});
  fakeGitHub("write", 422);
  assert.equal((await deliver(payload())).status, 500);
});

test("refuses a wrong or missing signature", async () => {
  const calls = fakeGitHub("write");
  assert.equal((await deliver(payload(), { secret: "other" })).status, 401);
  const unsigned = new Request("https://x/", { method: "POST", body: "{}" });
  assert.equal((await worker.fetch(unsigned as any, env)).status, 401);
  assert.equal((await handOver({ repository: "Lib", pr: 3 }, "secret")).status, 401);
  assert.equal(calls.length, 0);
});

test("posts a result, and never as a verdict", async () => {
  const calls = fakeGitHub("write");
  const review = { commit_id: "abc", body: "text", comments: [], event: "APPROVE" };
  assert.equal((await handOver({ repository: "Lib", pr: 3, outcome: { review } })).status, 200);
  const posted = calls.find(({ call }) => call === "POST /repos/Org/Lib/pulls/3/reviews");
  assert.deepEqual(posted?.body, { ...review, event: "COMMENT" });
});

test("says why a review could not be done", async () => {
  const calls = fakeGitHub("write");
  assert.equal((await handOver({ repository: "Lib", pr: 3, outcome: { failure: "the diff is too large" } })).status, 200);
  const posted = calls.find(({ call }) => call === "POST /repos/Org/Lib/issues/3/comments");
  assert.match(posted?.body.body, /the diff is too large/);
});

test("posts nowhere else", async () => {
  spyOn(console, "error").mockImplementation(() => {});
  const calls = fakeGitHub("write");
  assert.equal((await handOver({ repository: "Other", pr: 3, outcome: { failure: "x" } })).status, 500);
  assert.equal(calls.length, 0);
});

test("ignores everything else", async () => {
  const calls = fakeGitHub("write");
  const bot = { id: 9, body: "@ffl-automaton review", user: { login: "b", type: "Bot" } };
  for (const changes of [
    { action: "edited" },
    { comment: bot },
    { issue: { number: 3, state: "open" } },
    { issue: { number: 3, state: "closed", pull_request: {} } },
    { repository: { name: "Other", owner: { login: "Org" } } },
    { repository: { name: "Lib", owner: { login: "Else" } } },
  ]) {
    assert.equal((await deliver(payload(changes))).status, 200);
  }
  assert.equal((await deliver({ zen: "" }, { event: "ping" })).status, 200);
  assert.equal(calls.length, 0);
});
