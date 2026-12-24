// Receives the webhooks of the GitHub App and starts the workflow that does the work. It decides
// who may ask for what, and nothing else: no model and no code of a pull request runs here.

import { App } from "@octokit/app";
import { Octokit } from "@octokit/rest";

export interface Env {
  OWNER: string;
  AUTOMATION: string;
  REPOSITORIES: string[];
  APP_ID: string;
  APP_PRIVATE_KEY: string;
  WEBHOOK_SECRET: string;
}

export default {
  async fetch(request, env): Promise<Response> {
    if (request.method !== "POST") return new Response("ffl-automaton\n");
    const app = createApp(env);
    const payload = await request.text();
    const signature = request.headers.get("X-Hub-Signature-256") ?? "";
    if (!signature || !(await app.webhooks.verify(payload, signature))) {
      return new Response("bad signature\n", { status: 401 });
    }
    try {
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

function createApp(env: Env) {
  const app = new App({
    appId: env.APP_ID,
    privateKey: env.APP_PRIVATE_KEY,
    webhooks: { secret: env.WEBHOOK_SECRET },
    Octokit,
  });

  // A client that can do no more than the request at hand needs.
  async function client(installationId: number, repository: string, permissions: Record<string, string>) {
    const options = { type: "installation", installationId, repositoryNames: [repository], permissions };
    const { token } = (await app.octokit.auth(options)) as { token: string };
    return new Octokit({ auth: token });
  }

  app.webhooks.on("issue_comment.created", async ({ payload }) => {
    const { repository, issue, comment, installation } = payload;
    if (!installation || repository.owner.login !== env.OWNER) return;
    if (!env.REPOSITORIES.includes(repository.name)) return;
    if (!issue.pull_request || issue.state !== "open") return;
    if (!comment.user || comment.user.type === "Bot") return;
    const asked = command(comment.body);
    if (!asked) return;

    const target = { owner: env.OWNER, repo: repository.name };
    const github = await client(installation.id, target.repo, { pull_requests: "write" });
    const { data } = await github.rest.repos.getCollaboratorPermissionLevel({
      ...target,
      username: comment.user.login,
    });
    if (data.permission !== "admin" && data.permission !== "write") return;

    const dispatcher = await client(installation.id, env.AUTOMATION, { contents: "write" });
    await dispatcher.rest.repos.createDispatchEvent({
      owner: env.OWNER,
      repo: env.AUTOMATION,
      event_type: asked.name,
      client_payload: { repository: target.repo, pr: issue.number, language: asked.language },
    });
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
