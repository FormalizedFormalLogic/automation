import assert from "node:assert/strict";
import { createHmac, createVerify, generateKeyPairSync } from "node:crypto";
import { afterEach, test } from "node:test";
import worker, { appToken, command } from "../src/index.ts";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = (type: "pkcs1" | "pkcs8") => privateKey.export({ type, format: "pem" });
const env = {
  OWNER: "Org", AUTOMATION: "automation", REPOSITORIES: ["Lib"],
  APP_ID: "1", APP_PRIVATE_KEY: pem("pkcs1"), WEBHOOK_SECRET: "secret",
};
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const payload = (changes = {}) => ({
  action: "created",
  installation: { id: 7 },
  repository: { name: "Lib", owner: { login: "Org" } },
  issue: { number: 3, state: "open", pull_request: {} },
  comment: { id: 9, body: "@ffl-automaton review", user: { login: "someone", type: "User" } },
  ...changes,
});

function fakeGitHub(permission: string) {
  const calls: { call: string; body: any }[] = [];
  globalThis.fetch = async (url: any, { method, body }: any) => {
    const path = url.replace("https://api.github.com", "");
    calls.push({ call: `${method} ${path}`, body: body && JSON.parse(body) });
    if (path.endsWith("/access_tokens")) return Response.json({ token: "t" });
    if (path.endsWith("/permission")) return Response.json({ permission });
    if (path.endsWith("/dispatches")) return new Response(null, { status: 204 });
    return Response.json({});
  };
  return calls;
}

function deliver(data: object, { secret = "secret", event = "issue_comment" } = {}) {
  const body = JSON.stringify(data);
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const headers = { "X-GitHub-Event": event, "X-Hub-Signature-256": signature };
  return worker.fetch(new Request("https://x/", { method: "POST", body, headers }), env);
}

test("a command stands alone on its line", () => {
  assert.equal(command("Thanks.\r\n@ffl-automaton review\r\n"), "review");
  assert.equal(command("> @ffl-automaton review"), null);
  assert.equal(command("write @ffl-automaton review to start"), null);
  assert.equal(command("```\n@ffl-automaton review\n```"), null);
});

test("starts the workflow for a writer", async () => {
  const calls = fakeGitHub("write");
  const response = await deliver(payload());
  assert.equal(await response.text(), "started: review\n");
  const dispatch = calls.find(({ call }) => call === "POST /repos/Org/automation/dispatches");
  assert.deepEqual(dispatch.body, { event_type: "review", client_payload: { repository: "Lib", pr: 3 } });
  assert.ok(calls.some(({ call }) => call === "POST /repos/Org/Lib/issues/comments/9/reactions"));
});

test("does nothing for a reader", async () => {
  const calls = fakeGitHub("read");
  assert.match(await (await deliver(payload())).text(), /no write access/);
  assert.ok(!calls.some(({ call }) => call.includes("dispatches")));
});

test("refuses a wrong signature", async () => {
  const calls = fakeGitHub("write");
  assert.equal((await deliver(payload(), { secret: "other" })).status, 401);
  assert.equal(calls.length, 0);
});

test("ignores everything else", async () => {
  const calls = fakeGitHub("write");
  const bot = { id: 9, body: "@ffl-automaton review", user: { login: "b", type: "Bot" } };
  for (const changes of [
    { action: "edited" }, { comment: bot }, { issue: { number: 3, state: "open" } },
    { issue: { number: 3, state: "closed", pull_request: {} } },
    { repository: { name: "Other", owner: { login: "Org" } } },
    { repository: { name: "Lib", owner: { login: "Else" } } },
  ]) assert.match(await (await deliver(payload(changes))).text(), /^ignored/);
  assert.match(await (await deliver({ zen: "" }, { event: "ping" })).text(), /^ignored/);
  assert.equal(calls.length, 0);
});

test("signs with either form of the key", async () => {
  for (const type of ["pkcs1", "pkcs8"] as const) {
    const [header, claims, signature] = (await appToken("1", pem(type), 1000)).split(".");
    const check = createVerify("RSA-SHA256").update(`${header}.${claims}`);
    assert.ok(check.verify(publicKey, signature, "base64url"));
    assert.deepEqual(JSON.parse(Buffer.from(claims, "base64url")), { iat: 940, exp: 1540, iss: "1" });
  }
});
