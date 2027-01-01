# Review worker

The side of the automated review that GitHub sees: a Cloudflare Worker at `automaton.formalizedformallogic.org`.

- It receives the webhooks of the App `ffl-automaton`. When somebody with write access comments `@ffl-automaton review`, it puts a request in the queue `ffl-reviewbot`.
- It puts a request there by itself when a pull request that is not a draft gets the label `statement-formalized`, `proof-formalized` or `refactor`, when a draft with one of them is marked ready for review, and when the base of one that is ready becomes another branch.
- It shows how far a review is in the check "AI review", on the commit that was the latest when the review was asked for.
- When they answer a point of a review with `@ffl-automaton apply`, it puts a request for that change in the queue, with the rest of the answer as a message that says what else to do. It works on branches of the project only, not on forks.
- When they answer a point with `@ffl-automaton reject`, it marks the answer with 👀 and resolves the thread, also on forks and after the pull request is closed. Nothing is put in the queue: the server finds the answers on GitHub, and takes only those with that mark.
- It takes finished reviews at `/results` and posts them under the name of the App, always as a comment, never as an approval or a request for changes. Then it resolves the threads of earlier points that the review took over or closed.
- A review that the server hands back because Lean cannot be used is put on hold, with what was asked for. Nothing is posted; the check "AI review" says "On hold", without the reason. When something is pushed to the pull request, the review is put in the queue again, for a draft only if somebody had asked for it. In case a webhook is missed, the worker looks through those on hold every 10 minutes. They are kept in the Durable Object too, but not shown on the dashboard.
- It takes finished changes there too, and commits them to the branch of the pull request, unless that has moved on meanwhile: then the server does it again. Only `.lean` files are accepted.
- When a check suite of GitHub Actions fails on the latest commit of the pull request labelled `update-deps`, on the branch of that name, it puts a request for a repair in the queue, and shows how far that is in the check "AI repair". It commits the repair that comes back, which may change the Lean files of the library only, queues the merge unless that was left to a human, and says on the pull request what was changed. If the checks still fail after two repairs of the same update, it leaves the rest to a human.
- It takes care of pull requests that are to be merged and cannot be: those that the merge queue dropped for a conflict or for failed checks, unless something was pushed since, and those with auto-merge that conflict with `main`. GitHub sends no webhook for a conflict, so whenever a pull request is merged it looks at the others with auto-merge. In case a webhook is missed, it looks through all of them every 10 minutes. For each it puts a request in the queue to merge `main` into it, and shows how far that is in the check "AI merge". It commits the merge that comes back, never by force, queues the pull request again, and says there what was changed. The merge may differ from `main` only in the files of the pull request and the Lean files of the library. If the checks fail in the merge queue three times without a human queueing it in between, it leaves the rest to a human.
- When an issue of this repository gets the label `update-direction`, and nobody is assigned and no pull request belongs to it yet, it puts a request for one in the queue. It opens the pull request that comes back, which may change `AGENTS.md`, `README.md` and `directions/` only, with the same label, or says on the issue why there is none. It does not merge that one.
- It shows at [`/dashboard`](https://automaton.formalizedformallogic.org/dashboard) what the server is doing, what is waiting, and the last jobs that ended. It notes each request that it puts in the queue, and the server reports at `/status`. All this is kept in a Durable Object, [`src/dashboard.ts`](src/dashboard.ts). The page is public, so nothing goes there that GitHub does not show.

It alone holds the key of the App. The projects where it does all this are listed in [`wrangler.toml`](wrangler.toml), and the languages of the reviews in [`REVIEWER-LANG.json`](../REVIEWER-LANG.json). Both take effect when the worker is deployed.

## Setup

After `bun install`, logged in to the Cloudflare account that holds the domain:

1. Create the queue, and let it be read over HTTP: `bunx wrangler queues create ffl-reviewbot`, then `bunx wrangler queues consumer http add ffl-reviewbot`.
2. Deploy with `bun run deploy`.
3. Set the secrets with `bunx wrangler secret put <name>`:
   - `WEBHOOK_SECRET` and `RESULTS_SECRET`, two different random strings;
   - `APP_PRIVATE_KEY`, a private key of the App. The Workers runtime does not read the format GitHub hands out, so convert it on the way: `openssl pkcs8 -topk8 -nocrypt -in key.pem | bunx wrangler secret put APP_PRIVATE_KEY`.
4. In the settings of the App, give it read and write access to checks, contents, issues and pull requests, activate the webhook with the URL `https://automaton.formalizedformallogic.org/`, the secret `WEBHOOK_SECRET` and the content type `application/json`, and subscribe to "Check suite", "Issues", "Issue comment", "Pull request" and "Pull request review comment".
5. For the deployment from CI, create the environment `cloudflare` in the settings of this repository, allow only the branch `main` to deploy to it, and give it the secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`. The token is made from the template "Edit Cloudflare Workers", limited to this account and the zone of the domain, with the permission to read queues added, since Wrangler looks up the queue before it deploys.

## Changing it

Run `bun run check` before opening a pull request. Every push to `main` deploys the worker, once the other jobs of [`ci.yml`](../.github/workflows/ci.yml) have passed. Do not deploy by hand what is not on `main`: the next push undoes it. The server is not deployed along with it, so where a change concerns both, see [its README](../server/README.md#changing-it).
