# Review bot

What answers `@ffl-automaton review`.

1. The **worker** ([`../worker/`](../worker)), at `automaton.formalizedformallogic.org`, receives the comment, checks that its author has write access, and puts a request in a queue.
2. The **server** ([`src/`](src)), in a container on a machine of ours, takes requests from the queue one at a time. It builds the pull request, asks a model for points, builds every change the model proposes, and hands the result back.
3. The worker posts it under the name of the App. It always posts a comment, never an approval or a request for changes.

What the model is told is in [`directions/review.md`](../directions/review.md), which model it is and what it may use in [`config.toml`](config.toml), and which projects are listened to in [`worker/wrangler.toml`](../worker/wrangler.toml). The review itself is a library, [`src/review.ts`](src/review.ts), that knows nothing of the queue or the worker.

## What they say to each other

The two share no code, only these messages in JSON. Change both sides together.

The worker puts a request in the queue, as text; `language` is `en` or `ja`:

```json
{ "repository": "AlphaCentauri", "pr": 882, "language": "ja" }
```

The server answers with `POST /results`. The header `X-Signature-256` is `sha256=` and the HMAC-SHA256 of the body in hexadecimal, with `RESULTS_SECRET` as the key, as GitHub signs its webhooks. `review` holds `commit_id`, `body` and `comments` as [GitHub takes them](https://docs.github.com/en/rest/pulls/reviews#create-a-review-for-a-pull-request); if there is none, `failure` says why in its place:

```json
{ "repository": "AlphaCentauri", "pr": 882, "outcome": { "review": { "commit_id": "…", "body": "…", "comments": [] } } }
{ "repository": "AlphaCentauri", "pr": 882, "outcome": { "failure": "the diff is too large" } }
```

## Who can do what

A pull request can contain anything, and Lean runs code while it compiles. So each part holds only what it needs:

| part | network | credentials |
| --- | --- | --- |
| worker | GitHub | the key of the App |
| server | GitHub, the queue, the worker | the queue, the secret shared with the worker, and the model's |
| model, in a sandbox of the server | yes, for its own service | its own |
| Lean on a pull request, in a sandbox of the server | none | none |

The model sees the workspace and nothing else, can only read, and uses Lean through a socket. Whether something is "checked by Lean" is decided by the server, on a fresh copy, and never by what the model says. A pull request that sets out to deceive this check can: the label is a help to the reader of the change below it, not a proof about it.

The sandboxes are made with `bwrap`. For an ordinary user to make one inside a container, [`compose.yaml`](compose.yaml) turns off the system call filter of Docker and its masking of `/proc`. In return the container has no capabilities, cannot gain privileges, is read-only, and does not get the socket of Docker. A hole in the kernel is still a way out, so do not run it on a machine whose other contents matter more than that risk.

Rebuild with `docker compose build --pull --no-cache` to take the security fixes of Debian.

## Trying it

From `server/`, with Docker. This reviews a pull request and prints the result without posting it; it needs only the token of the model in `.env`.

```bash
docker compose build
docker compose run --rm server FormalizedFormalLogic/AlphaCentauri <n> ja
```

Everything it keeps is in the volume `state`: toolchains with the cache of Lake, and a record of each review. The clone of the project is there too, while the review lasts. It can be deleted while the server is stopped. Only one review runs at a time, so stop the server before trying something by hand.

## Setup

### Worker

From `worker/`, after `bun install`, logged in to the Cloudflare account that holds the domain:

1. `bunx wrangler queues create ffl-reviewbot`, then `bunx wrangler queues consumer http add ffl-reviewbot`.
2. `bun run deploy`.
3. Set the secrets with `bunx wrangler secret put <name>`: `WEBHOOK_SECRET` and `RESULTS_SECRET`, two different random strings, and `APP_PRIVATE_KEY`, a private key of the App. GitHub hands the key out in a format the Workers runtime does not read, so convert it on the way: `openssl pkcs8 -topk8 -nocrypt -in key.pem | bunx wrangler secret put APP_PRIVATE_KEY`.
4. In the settings of the App, activate the webhook with the URL `https://automaton.formalizedformallogic.org/`, the secret `WEBHOOK_SECRET` and the content type `application/json`, and subscribe to "Issue comment".

### Server

1. Write `.env` in this directory, readable only by its owner, with one `NAME=value` per line:
   - `CLOUDFLARE_ACCOUNT_ID`, `QUEUE_ID`, and `QUEUE_TOKEN`, an API token with the permission to edit queues;
   - `RESULTS_SECRET`, as in the worker;
   - `CLAUDE_CODE_OAUTH_TOKEN`, from `claude setup-token`.
2. `docker compose up -d --build`. It starts again with the machine. `docker compose logs -f` shows what it does.

## Changing it

Merging deploys nothing. After `bun run check` in the directory concerned, deploy the worker with `bun run deploy` in `worker/`, or the server with `docker compose up -d --build` here.

The versions of the Lean tools are fixed in `lean-tools/uv.lock`; renew them with `uv lock --upgrade` there.
