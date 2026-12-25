// The side of the review that GitHub sees. It takes the webhooks of the App, decides who may ask for
// what, and puts requests in a queue. A machine elsewhere works through them and hands the results
// back, and they are posted from here, so that the machine never holds a key to GitHub.

import { App } from "@octokit/app";
import { verify } from "@octokit/webhooks-methods";
import { Octokit } from "@octokit/rest";

export interface Env {
  OWNER: string;
  REPOSITORIES: string[];
  APP_ID: string;
  APP_PRIVATE_KEY: string;
  WEBHOOK_SECRET: string;
  RESULTS_SECRET: string;
  REQUESTS: Queue<string>;
}

interface Result {
  repository: string;
  pr: number;
  review?: {
    commit_id: string;
    body: string;
    comments: { path: string; line: number; side: "RIGHT"; start_line?: number; start_side?: "RIGHT"; body: string }[];
  };
  failure?: string;
}

export default {
  async fetch(request, env): Promise<Response> {
    if (request.method !== "POST") return new Response("ffl-automaton\n");
    const results = new URL(request.url).pathname === "/results";
    const payload = await request.text();
    const secret = results ? env.RESULTS_SECRET : env.WEBHOOK_SECRET;
    const signature = request.headers.get(results ? "X-Signature-256" : "X-Hub-Signature-256") ?? "";
    if (!signature || !(await verify(secret, payload, signature))) {
      return new Response("bad signature\n", { status: 401 });
    }
    const app = createApp(env);
    try {
      if (results) {
        await post(app, JSON.parse(payload), env);
        return Response.json({});
      }
      await app.webhooks.receive({
        id: request.headers.get("X-GitHub-Delivery") ?? "",
        name: request.headers.get("X-GitHub-Event") as "issue_comment",
        payload: JSON.parse(payload),
      });
      return new Response("ok\n");
    } catch (error) {
      // A failed delivery is shown in the settings of the App and can be sent again from there.
      console.error(error);
      return new Response("failed\n", { status: 500 });
    }
  },
} satisfies ExportedHandler<Env>;

// A client that can do no more than comment on the pull requests of one repository.
async function client(app: App, installationId: number, repository: string) {
  const options = {
    type: "installation",
    installationId,
    repositoryNames: [repository],
    permissions: { pull_requests: "write" },
  };
  const { token } = (await app.octokit.auth(options)) as { token: string };
  return new Octokit({ auth: token });
}

async function post(app: App, result: Result, env: Env) {
  if (!env.REPOSITORIES.includes(result.repository)) throw new Error("not one of our repositories");
  const target = { owner: env.OWNER, repo: result.repository };
  const { data: installation } = await app.octokit.request("GET /repos/{owner}/{repo}/installation", target);
  const github = await client(app, installation.id, target.repo);
  if (result.review) {
    const { commit_id, body, comments } = result.review;
    // Never a verdict, whatever was handed over.
    const review = { ...target, pull_number: result.pr, event: "COMMENT", commit_id, body, comments } as const;
    await github.rest.pulls.createReview(review);
  } else {
    const body = `The review could not be done: ${result.failure ?? "no reason was given"}.`;
    await github.rest.issues.createComment({ ...target, issue_number: result.pr, body });
  }
}

function createApp(env: Env): App {
  const app = new App({
    appId: env.APP_ID,
    privateKey: env.APP_PRIVATE_KEY,
    webhooks: { secret: env.WEBHOOK_SECRET },
    Octokit,
  });

  app.webhooks.on("issue_comment.created", async ({ payload }) => {
    const { repository, issue, comment, installation } = payload;
    if (!installation || repository.owner.login !== env.OWNER) return;
    if (!env.REPOSITORIES.includes(repository.name)) return;
    if (!issue.pull_request || issue.state !== "open") return;
    if (!comment.user || comment.user.type === "Bot") return;
    const asked = command(comment.body);
    if (!asked) return;

    const target = { owner: env.OWNER, repo: repository.name };
    const github = await client(app, installation.id, target.repo);
    const { data } = await github.rest.repos.getCollaboratorPermissionLevel({
      ...target,
      username: comment.user.login,
    });
    if (data.permission !== "admin" && data.permission !== "write") return;

    const wanted = { repository: target.repo, pr: issue.number, language: asked.language };
    // As text, since a queue read over HTTP delivers JSON encoded in base64.
    await env.REQUESTS.send(JSON.stringify(wanted), { contentType: "text" });
    await github.rest.reactions.createForIssueComment({ ...target, comment_id: comment.id, content: "eyes" });
  });

  return app;
}

// `@ffl-automaton review`, or `@ffl-automaton review ja` for a review in Japanese. The command stands
// alone on its line, so that quoting or explaining it does nothing.
export function command(text: string): { name: string; language: string } | null {
  const prose = text.replace(/^(```|~~~)[\s\S]*?^\1/gm, "");
  const match = prose.match(/^[ \t]*@ffl-automaton[ \t]+(review)(?:[ \t]+(en|ja))?[ \t]*\r?$/m);
  return match?.[1] ? { name: match[1], language: match[2] ?? "en" } : null;
}
