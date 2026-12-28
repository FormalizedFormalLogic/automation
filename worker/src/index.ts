// The side of the review that GitHub sees. It takes the webhooks of the App, decides who may ask for
// what, and puts requests in a queue. A machine elsewhere works through them and hands the results
// back, and they are posted from here, so that the machine never holds a key to GitHub.

import { App } from "@octokit/app";
import { Octokit, type RestEndpointMethodTypes } from "@octokit/rest";
import { verify } from "@octokit/webhooks-methods";
import languages from "../../REVIEWER-LANG.json";
import { type Asked, Dashboard, type Status } from "./dashboard.ts";
import page from "./dashboard.html";

export { Dashboard };

type Language = "en" | "ja";

/** What is put in the queue, as JSON. The server reads it. */
interface Wanted {
  /** By which the dashboard knows it. */
  id: string;
  repository: string;
  pr: number;
  /** A review, with the comment that asked for it if one did, the change that a comment of a review proposes, with what else is asked for, or the repair of a dependency bump. */
  wanted: { review: { language: Language; comment?: number; message: string; check: number } } | { apply: number; message: string } | { repair: { head: string; check: number } };
}

/** What the server posts to `/results`, as JSON, signed the way GitHub signs its webhooks. */
interface Result {
  repository: string;
  pr: number;
  /** The comment that was accepted, or else the one that asked for a review, if one did. */
  comment?: number;
  request?: number;
  /** The check that shows how far a review is. */
  check?: number;
  outcome:
    | { started: true }
    | { review: Pick<RestEndpointMethodTypes["pulls"]["createReview"]["parameters"], "commit_id" | "body" | "comments"> }
    | { commit: { head: string; files: { path: string; contents: string }[] } }
    | { failure: string };
}

/** The same for an issue about the directions, which is put in the queue as `{ issue }`. */
interface Answer {
  issue: number;
  outcome:
    | { draft: { head: string; title: string; body: string; author: string; files: { path: string; contents: string }[] } }
    | { failure: string };
}

/** The same for a dependency bump whose checks failed. */
interface Fixed {
  repository: string;
  pr: number;
  check: number;
  bump:
    | { started: true }
    | { repaired: { head: string; files: { path: string; contents: string }[]; deleted: string[]; summary: string; author: string } }
    /** There is nothing to repair, and nobody has to know. */
    | { skipped: string }
    | { failure: string };
}

export interface Env {
  OWNER: string;
  DIRECTIONS: string;
  REPOSITORIES: string[];
  APP_ID: string;
  APP_PRIVATE_KEY: string;
  WEBHOOK_SECRET: string;
  RESULTS_SECRET: string;
  REQUESTS: Queue<string>;
  DASHBOARD: DurableObjectNamespace<Dashboard>;
}

/** The labels of a pull request that is reviewed without being asked for. */
const REVIEWED = ["statement-formalized", "proof-formalized", "refactor"];
/** The label of an issue that asks for a change of the directions, and of the pull request for it. */
const DIRECTION = "update-direction";
/** The branch and the label of the pull request that updates the dependencies of a project. */
const BUMP = "update-deps";
const REPAIR = "refactor: Adapt to the updated dependencies";
/** A repair that passed on our machine and still fails its checks is repaired again no more often than this. */
const REPAIRS = 2;

/** The page of the dashboard loads nothing from elsewhere. */
const PAGE = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
};

/** There is one dashboard for all projects. */
const dashboard = (env: Env) => env.DASHBOARD.get(env.DASHBOARD.idFromName("dashboard"));

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    // Somebody with a browser.
    if (request.method !== "POST") {
      if (pathname === "/dashboard") return new Response(page, { headers: PAGE });
      if (pathname === "/dashboard/state.json") {
        return Response.json(await dashboard(env).state(), { headers: { "Cache-Control": "no-store" } });
      }
      return Response.redirect("https://github.com/FormalizedFormalLogic/automation", 302);
    }
    const status = pathname === "/status";
    // What comes from the server, and not from GitHub.
    const results = status || pathname === "/results";
    const payload = await request.text();
    const secret = results ? env.RESULTS_SECRET : env.WEBHOOK_SECRET;
    const signature = request.headers.get(results ? "X-Signature-256" : "X-Hub-Signature-256") ?? "";
    if (!signature || !(await verify(secret, payload, signature))) {
      return new Response("bad signature\n", { status: 401 });
    }
    if (status) {
      await dashboard(env).report(JSON.parse(payload) as Status);
      return Response.json({});
    }
    const app = createApp(env);
    try {
      if (results) {
        const result = JSON.parse(payload) as Result | Answer | Fixed;
        const done =
          "issue" in result
            ? await propose(app, result, env)
            : "bump" in result
              ? await fix(app, result, env)
              : await post(app, result, env);
        return done ? Response.json({}) : new Response("the pull request has moved on\n", { status: 409 });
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
};

// A client for one repository, that can do no more than comment on its pull requests unless it is given more.
async function client(app: App, installationId: number, repository: string, more?: { contents?: "write"; checks?: "write"; issues?: "write" }) {
  const options = {
    type: "installation",
    installationId,
    repositoryNames: [repository],
    permissions: { pull_requests: "write", ...more },
  };
  const { token } = (await app.octokit.auth(options)) as { token: string };
  return new Octokit({ auth: token });
}

async function post(app: App, { repository, pr, comment, request, check, outcome }: Result, env: Env): Promise<boolean> {
  if (!env.REPOSITORIES.includes(repository)) throw new Error("not one of our repositories");
  const target = { owner: env.OWNER, repo: repository };
  const { data: installation } = await app.octokit.request("GET /repos/{owner}/{repo}/installation", target);
  const github = await client(app, installation.id, target.repo, "commit" in outcome ? { contents: "write" } : { checks: "write" });
  const run = check ? { ...target, check_run_id: check } : null;
  if ("started" in outcome) {
    if (run) await github.rest.checks.update({ ...run, status: "in_progress" });
    return true;
  }
  if ("review" in outcome) {
    // Never a verdict, whatever else the result says.
    const { commit_id, body, comments } = outcome.review;
    const { data: review } = await github.rest.pulls.createReview({
      ...target,
      pull_number: pr,
      event: "COMMENT",
      commit_id,
      body,
      comments,
    });
    // Points are no verdict either, so the check succeeds with them. The first line says how many there are.
    const output = { title: body?.split("\n")[0] ?? "", summary: `[The review](${review.html_url}) of ${commit_id}` };
    if (run) await settled(github.rest.checks.update({ ...run, conclusion: "success", details_url: review.html_url, output }));
    return true;
  }
  if ("failure" in outcome) {
    if (comment) {
      const body = `The change could not be made: ${outcome.failure}.`;
      await github.rest.pulls.createReplyForReviewComment({ ...target, pull_number: pr, comment_id: comment, body });
    } else {
      const link = `https://github.com/${target.owner}/${target.repo}/pull/${pr}#issuecomment-${request}`;
      const which = request ? `The review asked for [here](${link})` : "The automatic review";
      const body = `${which} could not be done: ${outcome.failure}.`;
      await github.rest.issues.createComment({ ...target, issue_number: pr, body });
      const output = { title: "The review could not be done", summary: outcome.failure };
      if (run) await settled(github.rest.checks.update({ ...run, conclusion: "neutral", output }));
    }
    return true;
  }
  if (!comment) throw new Error("a commit without a comment");
  const { head, files } = outcome.commit;
  const { data: pull } = await github.rest.pulls.get({ ...target, pull_number: pr });
  if (pull.state !== "open" || pull.head.repo?.id !== pull.base.repo.id) throw new Error("not a branch to commit to");
  if (pull.head.ref === pull.base.repo.default_branch) throw new Error("not a branch of a pull request");
  if (!files.length || !files.every(({ path }) => /^[\w/]+\.lean$/.test(path))) throw new Error("not only Lean files");
  if (pull.head.sha !== head) return false;
  const { createCommitOnBranch: made } = await github.graphql<{ createCommitOnBranch: { commit: { oid: string } } }>(
    `mutation ($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }`,
    {
      input: {
        branch: { repositoryNameWithOwner: `${target.owner}/${target.repo}`, branchName: pull.head.ref },
        expectedHeadOid: head,
        message: { headline: "refactor: Apply a point of the review", body: `${pull.html_url}#discussion_r${comment}` },
        fileChanges: { additions: files.map(({ path, contents }) => ({ path, contents })) },
      },
    },
  );
  // The commit is there: from here on a failure must not make the server send it again.
  try {
    const body = `Done in ${made.commit.oid}. The project builds with it.`;
    await github.rest.pulls.createReplyForReviewComment({ ...target, pull_number: pr, comment_id: comment, body });
    await resolve(github, target, pr, comment);
  } catch (error) {
    console.error(error);
  }
  return true;
}

/** Commit the repair of a dependency bump, which then merges itself, or say why there is none. */
async function fix(app: App, { repository, pr, check, bump }: Fixed, env: Env): Promise<boolean> {
  if (!env.REPOSITORIES.includes(repository)) throw new Error("not one of our repositories");
  const target = { owner: env.OWNER, repo: repository };
  const { data: installation } = await app.octokit.request("GET /repos/{owner}/{repo}/installation", target);
  const github = await client(app, installation.id, target.repo, { contents: "write", checks: "write" });
  const run = { ...target, check_run_id: check };
  const say = (body: string) => github.rest.issues.createComment({ ...target, issue_number: pr, body });
  const conclude = (conclusion: "success" | "neutral", title: string, summary: string) =>
    settled(github.rest.checks.update({ ...run, conclusion, output: { title, summary } }));
  if ("started" in bump) {
    await github.rest.checks.update({ ...run, status: "in_progress" });
    return true;
  }
  if ("skipped" in bump) {
    await conclude("neutral", "Nothing to repair here", bump.skipped);
    return true;
  }
  if ("failure" in bump) {
    await say(`The project could not be repaired: ${bump.failure}.`);
    await conclude("neutral", "The project could not be repaired", bump.failure);
    return true;
  }
  const { head, files, deleted, summary, author } = bump.repaired;
  const { data: pull } = await github.rest.pulls.get({ ...target, pull_number: pr });
  if (!isBump(pull)) throw new Error("not a dependency bump");
  if (pull.state !== "open" || pull.head.sha !== head) {
    await conclude("neutral", "The repair came too late", "the pull request has moved on");
    return false;
  }
  const paths = [...files.map(({ path }) => path), ...deleted];
  const inLibrary = (path: string) =>
    (path === `${repository}.lean` || path.startsWith(`${repository}/`)) && path.endsWith(".lean") && !path.split("/").includes("..");
  if (!paths.length || !paths.every(inLibrary)) throw new Error("not only files of the library");
  const { createCommitOnBranch: made } = await github.graphql<{ createCommitOnBranch: { commit: { oid: string } } }>(
    `mutation ($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }`,
    {
      input: {
        branch: { repositoryNameWithOwner: `${target.owner}/${target.repo}`, branchName: pull.head.ref },
        expectedHeadOid: head,
        message: { headline: REPAIR, body: `${summary}\n\nCo-Authored-By: ${author}` },
        fileChanges: {
          additions: files.map(({ path, contents }) => ({ path, contents })),
          deletions: deleted.map((path) => ({ path })),
        },
      },
    },
  );
  // Usually it is queued since the pull request was opened. GitHub refuses if nothing is required of the
  // pull request, and merges only once the required checks are green.
  await settled(
    github.graphql(
      `mutation ($id: ID!) { enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: SQUASH }) { clientMutationId } }`,
      { id: pull.node_id },
    ),
  );
  await settled(say(`Repaired in ${made.commit.oid}, by an AI agent. It is merged once the checks are green.\n\n${summary}`));
  await conclude("success", "Repaired", `in ${made.commit.oid}`);
  return true;
}

/** Whether a pull request is the one of the workflow that updates the dependencies, and not from a fork. */
function isBump(pull: { head: { ref: string; repo: { id: number } | null }; base: { repo: { id: number } }; labels: { name: string }[] }) {
  return pull.head.ref === BUMP && pull.head.repo?.id === pull.base.repo.id && pull.labels.some(({ name }) => name === BUMP);
}

/** Open the pull request for an issue about the directions, or say there why there is none. */
async function propose(app: App, { issue, outcome }: Answer, env: Env): Promise<boolean> {
  const target = { owner: env.OWNER, repo: env.DIRECTIONS };
  const { data: installation } = await app.octokit.request("GET /repos/{owner}/{repo}/installation", target);
  const github = await client(app, installation.id, target.repo, { issues: "write", contents: "write" });
  if ("failure" in outcome) {
    const body = `No pull request was opened for this: ${outcome.failure}.`;
    await github.rest.issues.createComment({ ...target, issue_number: issue, body });
    return true;
  }
  const { head, title, body, author, files } = outcome.draft;
  const allowed = /^(AGENTS|README|directions\/[\w/-]+)\.md$/;
  if (!files.length || !files.every(({ path }) => allowed.test(path))) throw new Error("not only directions");
  // Somebody was faster, or this is sent for the second time.
  if (await hasPullRequest(github, target, issue)) return true;
  const branch = `${issue}-${DIRECTION}`;
  const ref = `heads/${branch}`;
  const { data: found } = await github.rest.git.listMatchingRefs({ ...target, ref });
  // Without a pull request it is what an attempt that failed halfway left behind.
  if (found.some((one) => one.ref === `refs/${ref}`)) await github.rest.git.deleteRef({ ...target, ref });
  await github.rest.git.createRef({ ...target, ref: `refs/${ref}`, sha: head });
  await github.graphql(
    `mutation ($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }`,
    {
      input: {
        branch: { repositoryNameWithOwner: `${target.owner}/${target.repo}`, branchName: branch },
        expectedHeadOid: head,
        message: { headline: title, body: `Co-Authored-By: ${author}` },
        fileChanges: { additions: files.map(({ path, contents }) => ({ path, contents })) },
      },
    },
  );
  const { data: repository } = await github.rest.repos.get(target);
  const base = repository.default_branch;
  const { data: pull } = await github.rest.pulls.create({ ...target, head: branch, base, title, body });
  await settled(github.rest.issues.addLabels({ ...target, issue_number: pull.number, labels: [DIRECTION] }));
  return true;
}

/** Whether a pull request closes the issue, or was meant to and has been closed itself. */
async function hasPullRequest(github: Octokit, target: { owner: string; repo: string }, issue: number) {
  const query = `query ($owner: String!, $repo: String!, $issue: Int!) {
    repository(owner: $owner, name: $repo) { issue(number: $issue) {
      closedByPullRequestsReferences(first: 1, includeClosedPrs: true) { totalCount }
    } }
  }`;
  interface Found {
    repository: { issue: { closedByPullRequestsReferences: { totalCount: number } } };
  }
  const { repository } = await github.graphql<Found>(query, { ...target, issue });
  return repository.issue.closedByPullRequestsReferences.totalCount > 0;
}

// What was posted is there: a failure after it must not make the server send it again.
async function settled(update: Promise<unknown>) {
  await update.catch((error) => console.error(error));
}

async function resolve(github: Octokit, target: { owner: string; repo: string }, pr: number, comment: number) {
  const query = `query ($owner: String!, $repo: String!, $pr: Int!) {
    repository(owner: $owner, name: $repo) { pullRequest(number: $pr) {
      reviewThreads(last: 100) { nodes { id comments(first: 1) { nodes { databaseId } } } }
    } }
  }`;
  interface Threads {
    repository: {
      pullRequest: { reviewThreads: { nodes: { id: string; comments: { nodes: { databaseId: number }[] } }[] } };
    };
  }
  const { repository } = await github.graphql<Threads>(query, { ...target, pr });
  const threads = repository.pullRequest.reviewThreads.nodes;
  const thread = threads.find(({ comments }) => comments.nodes[0]?.databaseId === comment);
  if (!thread) return;
  const mutation = `mutation ($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { id } } }`;
  await github.graphql(mutation, { id: thread.id });
}

function createApp(env: Env): App {
  const app = new App({
    appId: env.APP_ID,
    privateKey: env.APP_PRIVATE_KEY,
    webhooks: { secret: env.WEBHOOK_SECRET },
    Octokit,
  });

  // As text, since a queue read over HTTP delivers JSON encoded in base64.
  const ask = async (wanted: Omit<Wanted, "id"> | { issue: number }, about: Omit<Asked, "id">) => {
    const id = crypto.randomUUID();
    await env.REQUESTS.send(JSON.stringify({ id, ...wanted }), { contentType: "text" });
    // The request is in the queue: that it is not shown must not make GitHub deliver the webhook again.
    await settled(dashboard(env).ask({ id, ...about }));
  };

  // Put a review in the queue, with a check on the pull request that shows how far it is.
  const askReview = async (
    github: Octokit,
    repository: string,
    pull: { number: number; title: string; head: { sha: string }; user: { login: string } | null },
    review: { language: Language | null; comment?: number; message: string },
  ) => {
    const target = { owner: env.OWNER, repo: repository };
    const { data: check } = await github.rest.checks.create({ ...target, name: "AI review", head_sha: pull.head.sha, status: "queued" });
    const language = review.language ?? (languages as Record<string, Language>)[pull.user?.login ?? ""] ?? "en";
    const about = { kind: "review", repository, number: pull.number, title: pull.title } as const;
    await ask({ repository, pr: pull.number, wanted: { review: { ...review, language, check: check.id } } }, about);
  };

  app.webhooks.on("issue_comment.created", async ({ payload }) => {
    const { repository, issue, comment, installation } = payload;
    if (!installation || repository.owner.login !== env.OWNER) return;
    if (!env.REPOSITORIES.includes(repository.name)) return;
    if (!issue.pull_request || issue.state !== "open") return;
    if (!comment.user || comment.user.type === "Bot") return;
    const asked = command(comment.body);
    if (asked?.name !== "review") return;

    const target = { owner: env.OWNER, repo: repository.name };
    const github = await client(app, installation.id, target.repo, { checks: "write" });
    if (!(await mayWrite(github, target, comment.user.login))) return;

    const { language, message } = asked;
    const { data: pull } = await github.rest.pulls.get({ ...target, pull_number: issue.number });
    await askReview(github, target.repo, pull, { language, comment: comment.id, message });
    await github.rest.reactions.createForIssueComment({ ...target, comment_id: comment.id, content: "eyes" });
  });

  // A formalization or a refactoring that is ready is reviewed without being asked for. Labels given while
  // a pull request is opened arrive as `labeled` too, so `opened` would only repeat them. Labelling takes
  // rights of its own.
  app.webhooks.on(["pull_request.labeled", "pull_request.ready_for_review"], async ({ payload }) => {
    const { repository, pull_request: pull, installation } = payload;
    if (!installation || repository.owner.login !== env.OWNER) return;
    if (!env.REPOSITORIES.includes(repository.name)) return;
    if (pull.state !== "open" || pull.draft) return;
    const labels = payload.action === "labeled" ? [payload.label] : pull.labels;
    if (!labels.some((label) => label && REVIEWED.includes(label.name))) return;
    const github = await client(app, installation.id, repository.name, { checks: "write" });
    await askReview(github, repository.name, pull, { language: null, message: "" });
  });

  // An issue that asks for a change of the directions gets a pull request without being asked for one,
  // unless somebody is at it. Labels given while an issue is opened arrive as `labeled` too.
  app.webhooks.on("issues.labeled", async ({ payload }) => {
    const { repository, issue, label, installation } = payload;
    if (!installation || repository.owner.login !== env.OWNER || repository.name !== env.DIRECTIONS) return;
    if (label?.name !== DIRECTION || issue.state !== "open" || issue.assignees.length) return;
    const target = { owner: env.OWNER, repo: repository.name };
    const github = await client(app, installation.id, target.repo, { issues: "write" });
    if (await hasPullRequest(github, target, issue.number)) return;
    await ask({ issue: issue.number }, { kind: "directions", repository: target.repo, number: issue.number, title: issue.title });
    await github.rest.reactions.createForIssue({ ...target, issue_number: issue.number, content: "eyes" });
  });

  // A dependency bump whose checks failed is repaired. Running the failed checks again asks for it again.
  app.webhooks.on("check_suite.completed", async ({ payload }) => {
    const { repository, check_suite: suite, installation } = payload;
    if (!installation || repository.owner.login !== env.OWNER) return;
    if (!env.REPOSITORIES.includes(repository.name)) return;
    if (suite.app.slug !== "github-actions" || suite.head_branch !== BUMP) return;
    if (suite.conclusion !== "failure" && suite.conclusion !== "timed_out") return;

    const target = { owner: env.OWNER, repo: repository.name };
    const github = await client(app, installation.id, target.repo, { checks: "write" });
    const { data: pulls } = await github.rest.pulls.list({ ...target, state: "open", head: `${env.OWNER}:${BUMP}` });
    const pull = pulls.find((one) => isBump(one) && one.head.sha === suite.head_sha);
    if (!pull) return;
    // Each workflow has a suite of its own, and several may fail.
    const name = "AI repair";
    const { data: runs } = await github.rest.checks.listForRef({ ...target, ref: suite.head_sha, check_name: name });
    if (runs.check_runs.some(({ status }) => status !== "completed")) return;

    const commits = await github.paginate(github.rest.pulls.listCommits, { ...target, pull_number: pull.number, per_page: 100 });
    const last = commits.findLastIndex(({ commit }) => !commit.message.startsWith(REPAIR));
    if (commits.length - 1 - last >= REPAIRS) {
      const body = "The checks still fail after repeated repairs, so this one is left to a human.";
      await github.rest.issues.createComment({ ...target, issue_number: pull.number, body });
      return;
    }
    const { data: check } = await github.rest.checks.create({ ...target, name, head_sha: suite.head_sha, status: "queued" });
    const about = { kind: "repair", repository: target.repo, number: pull.number, title: pull.title } as const;
    await ask({ repository: target.repo, pr: pull.number, wanted: { repair: { head: suite.head_sha, check: check.id } } }, about);
  });

  // The answer to a point of a review.
  app.webhooks.on("pull_request_review_comment.created", async ({ payload }) => {
    const { repository, pull_request: pull, comment, installation } = payload;
    if (!installation || repository.owner.login !== env.OWNER) return;
    if (!env.REPOSITORIES.includes(repository.name)) return;
    if (!comment.in_reply_to_id) return;
    if (!comment.user || comment.user.type === "Bot") return;
    const answer = command(comment.body);
    const rejected = answer?.name === "reject";
    if (!answer || (!rejected && (answer.name !== "apply" || pull.state !== "open"))) return;

    const target = { owner: env.OWNER, repo: repository.name };
    // GitHub wants the right to write contents of whoever resolves a thread.
    const github = await client(app, installation.id, target.repo, rejected ? { contents: "write" } : {});
    if (!(await mayWrite(github, target, comment.user.login))) return;
    const { data: point } = await github.rest.pulls.getReviewComment({ ...target, comment_id: comment.in_reply_to_id });
    // Only a point of ours can be accepted or rejected, and the App cannot commit to a fork.
    const possible = point.user?.login === "ffl-automaton[bot]" && (rejected || pull.head.repo?.id === repository.id);
    if (possible && !rejected) {
      const about = { kind: "apply", repository: target.repo, number: pull.number, title: pull.title } as const;
      await ask({ repository: target.repo, pr: pull.number, wanted: { apply: point.id, message: answer.message } }, about);
    }
    // The comment itself is the memory of a rejection. The server takes only those with this reaction.
    const content = possible ? "eyes" : "confused";
    await github.rest.reactions.createForPullRequestReviewComment({ ...target, comment_id: comment.id, content });
    if (possible && rejected) await resolve(github, target, pull.number, point.id);
  });

  return app;
}

async function mayWrite(github: Octokit, target: { owner: string; repo: string }, username: string): Promise<boolean> {
  const { data } = await github.rest.repos.getCollaboratorPermissionLevel({ ...target, username });
  return data.permission === "admin" || data.permission === "write";
}

// `@ffl-automaton review`, with `en` or `ja` for a language other than that of the author, and
// `@ffl-automaton apply` or `@ffl-automaton reject` in answer to a point of it. The command starts its line, so
// that quoting it does nothing. What else is wanted may follow `apply` there, and the reason `reject`, which the
// server reads by itself; nothing follows `review`. The rest of the comment belongs to the message too.
export function command(text: string): { name: string; language: Language | null; message: string } | null {
  const line = /^[ \t]*@ffl-automaton[ \t]+(?:(review)(?:[ \t]+(en|ja))?[ \t]*|(apply|reject)\b(.*))\r?$/m;
  const match = text.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").match(line);
  const name = match?.[1] ?? match?.[3];
  if (!match || !name) return null;
  // A message in the queue has to stay below 128 KB.
  const message = text.replace(match[0], () => match[4] ?? "").trim().slice(0, 20_000);
  return { name, language: (match[2] ?? null) as Language | null, message };
}
