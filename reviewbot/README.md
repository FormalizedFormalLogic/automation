# Review bot

What answers `@ffl-automaton review`.

1. The **worker** ([`worker/`](worker)), at `automaton.formalizedformallogic.org`, receives the comment, checks that its author has write access, and puts a request in a queue.
2. The **runner** ([`runner.py`](runner.py)), on a machine of ours, takes requests from the queue one at a time. It builds the pull request, asks a model for points, builds every change the model proposes, and hands the result back.
3. The worker posts it under the name of the App. It always posts a comment, never an approval or a request for changes.

What the model is told is in [`directions/review.md`](../directions/review.md), which model it is and what it may use in [`config.toml`](config.toml), and which projects are listened to in [`worker/wrangler.toml`](worker/wrangler.toml).

## Who can do what

A pull request can contain anything, and Lean runs code while it compiles. So each part holds only what it needs:

| part | network | credentials |
| --- | --- | --- |
| worker | GitHub | the key of the App |
| runner | GitHub, the queue, the worker | the queue, and the secret shared with the worker |
| model, in `bwrap` | its own service | its own |
| Lean on a pull request, in Docker | none | none |

The model sees the workspace and nothing else of the machine, can only read, and uses Lean through a socket. Whether something is "checked by Lean" is decided by the runner, on a fresh copy, and never by what the model says. A pull request that sets out to deceive this check can: the label is a help to the reader of the change below it, not a proof about it.

The image for Lean carries no known vulnerability in its system packages. One in `orjson`, which the Lean tools depend on, has no fix yet; it is reachable only by code that already runs in that container. Rebuild with `docker build --no-cache` to take fixes.

## Trying it

Docker, `bwrap`, `git` and the command line of the model are needed. This reviews a pull request and prints the result without posting it; the first run for a project takes several minutes and some 12 GB.

```bash
python3 runner.py FormalizedFormalLogic/AlphaCentauri <n> --language ja
```

Everything it keeps is in `~/.local/state/ffl-reviewbot`: built projects, toolchains, and a record of each review. It can be deleted while the runner is stopped.

## Setup

### Worker

From `worker/`, after `npm ci`, logged in to the Cloudflare account that holds the domain:

1. `npx wrangler queues create ffl-reviewbot`, then `npx wrangler queues consumer http add ffl-reviewbot`.
2. `npm run deploy`.
3. Set the secrets with `npx wrangler secret put <name>`: `WEBHOOK_SECRET` and `RESULTS_SECRET`, two different random strings, and `APP_PRIVATE_KEY`, a private key of the App. GitHub hands the key out in a format the Workers runtime does not read, so convert it on the way: `openssl pkcs8 -topk8 -nocrypt -in key.pem | npx wrangler secret put APP_PRIVATE_KEY`.
4. In the settings of the App, activate the webhook with the URL `https://automaton.formalizedformallogic.org/`, the secret `WEBHOOK_SECRET` and the content type `application/json`, and subscribe to "Issue comment".

### Runner

1. Clone this repository to `~/.local/share/ffl-reviewbot`. What runs is this clone, so update it with `git pull` and restart the service.
2. Write `~/.config/ffl-reviewbot.env`, readable only by its owner, with one `NAME=value` per line:
   - `CLOUDFLARE_ACCOUNT_ID`, `QUEUE_ID`, and `QUEUE_TOKEN`, an API token with the permission to edit queues;
   - `RESULTS_SECRET`, as in the worker;
   - `CLAUDE_CODE_OAUTH_TOKEN`, from `claude setup-token`.
3. Copy [`ffl-reviewbot.service`](ffl-reviewbot.service) to `~/.config/systemd/user/`, then `systemctl --user enable --now ffl-reviewbot`, and `loginctl enable-linger` to keep it running without a login. `journalctl --user -u ffl-reviewbot` shows what it does.

## Changing it

Merging deploys nothing. Run the tests, then deploy the worker or restart the runner:

```bash
python3 -m unittest discover -s reviewbot
cd reviewbot/worker && npm run check && npm test
```

The versions of the Lean tools are fixed in `container/requirements.txt`; renew them with `uv pip compile --universal --python-version 3.13 --generate-hashes --upgrade requirements.in -o requirements.txt` in `container/`.
