# Review server

What does the automated review, in a container on a machine of ours. It takes requests from a queue, two at a time, or as many as `parallel` in [`config.toml`](config.toml) says. For each it clones and builds the pull request, takes what that changes against the branch it is to be merged into, be it `main` or that of another pull request, asks a model for points, has the model try to refute them, builds every change proposed, and hands the result over to be posted.

If the pull request changes the dependencies or does not build, nothing could be checked with Lean. Then no model is asked, and the review is handed back to the worker, which keeps it on hold and asks for it again when the pull request has another commit.

Only one of the requests uses Lean to build or to check something at any moment: the others wait for their turn, while the models are asked at the same time. The time that a request waits for another does not count against its limits. Requests for the same pull request are done one after the other. The Lean tools that a model tries things out with do not wait, or its time would run out; each takes up to about 5 GB, which every build leaves free for the other requests. If memory runs out all the same, they are ended before the build.

If the machine runs out of memory or time while it builds, that says nothing about the pull request. The server then waits and builds again, and other builds wait with it. After two hours lost this way it gives up. `pause` and `patience` in [`config.toml`](config.toml) set the times.

Before each build it looks at how much memory is free, on the machine and below the limit of the container, and has Lean compile only as many modules at once as fit. What starts on the machine later is not foreseen; for that there is the limit, and the building again.

When a maintainer accepts a point, it makes that change on the pull request as it is then: with what was proposed if that still fits, and otherwise by asking the model for it. If the maintainer asked for more along with it, the model is always asked, and does both or neither. The change may be of any size, unlike what a review proposes by itself. It is handed over to be committed only if the whole project builds with it. Changes accepted one after the other are therefore checked together.

It also gives the model the points of earlier reviews of the pull request whose threads are still open. Those that still hold are made again, checked like any other, and those that do not are listed in the review; either way the worker resolves the old thread once the review is posted. One that could not be checked this time keeps its thread.

Before each review it collects the points that maintainers rejected with `@ffl-automaton reject`, in all projects, from the comments on GitHub, and gives them to the model with their reasons. Nothing of this is stored here. If a project cannot be read, the log says so and the review goes on without its rejections.

For an issue labelled `update-direction` it writes the change to the directions and hands it over to be opened as a pull request. Nothing is compiled for that.

For a pull request labelled `update-deps` whose checks failed, it repairs the project. It builds the dependencies first: if one of them does not build with the new pins, there is nothing to repair here yet. Then it asks the model for changes and does what CI does, over and over, until that passes. After that the model is asked to bring the project in line with what the dependencies have now, which is dropped if it does not pass too. This may go on for a few hours; reviews get their turn between its builds.

For a pull request that is to be merged but conflicts with `main`, or failed in the merge queue, it merges `main` into it and does what CI does. If there were no conflicts, or only in the list of imports, and that passes, no model is asked. Otherwise the model resolves the conflicts and repairs the rest, over and over, until it passes. The limits are those of the repair of a dependency update.

Why something could not be done is said on GitHub only if it is about what was asked for, such as a diff that is too large. If it is because of a build or of this machine, GitHub and the dashboard learn only that it was not done, and the reason is in the log.

Whenever it begins something else, and every minute, it reports to the worker what it is doing, for the [dashboard](https://automaton.formalizedformallogic.org/dashboard). The details of unexpected errors stay in the log. If the reports do not arrive, the work goes on without them.

- [`directions/review.md`](../directions/review.md) says what to report.
- [`config.toml`](config.toml) sets the model and the limits.
- [`src/review.ts`](src/review.ts) is the review itself, as a library, and [`src/accept.ts`](src/accept.ts) the change that is accepted; [`src/directions.ts`](src/directions.ts) makes the change to the directions; [`src/repair.ts`](src/repair.ts) repairs a dependency update, and [`src/merge.ts`](src/merge.ts) merges `main` into a pull request, both with [`src/workbench.ts`](src/workbench.ts); [`src/progress.ts`](src/progress.ts) keeps what is reported, and [`src/log.ts`](src/log.ts) sets up the log, which [LogTape](https://logtape.org) writes; [`src/turns.ts`](src/turns.ts) has the requests wait for each other; [`src/main.ts`](src/main.ts) is the server around it.

## Trying it

The first reviews a pull request, the second makes the change of a comment of a review, the third the change to the directions that an issue asks for, the fourth the repair of a dependency update, and the fifth the merge of `main` into a pull request. They print the result, and post and commit nothing. It needs only `MEMORY_LIMIT` and `CLAUDE_CODE_OAUTH_TOKEN` in `.env`, and the server must be stopped, since only one can run at a time.

```bash
docker compose build
docker compose run --rm server FormalizedFormalLogic/AlphaCentauri <n> ja
docker compose run --rm server FormalizedFormalLogic/AlphaCentauri <n> apply <comment> ['<what else to do>']
docker compose run --rm server issue <n>
docker compose run --rm server FormalizedFormalLogic/AlphaCentauri <n> repair
docker compose run --rm server FormalizedFormalLogic/AlphaCentauri <n> merge
```

## Running it

1. Write `.env` in this directory, readable only by its owner, with one `NAME=value` per line:
   - `MEMORY_LIMIT`, the most memory the container may take, such as `44g` on a machine with 60 GB; without it `docker compose` refuses to do anything;
   - `CLOUDFLARE_ACCOUNT_ID`, `QUEUE_ID`, and `QUEUE_TOKEN`, an API token with the permission to edit queues;
   - `RESULTS_SECRET`, the same as in the [worker](../worker/README.md);
   - `CLAUDE_CODE_OAUTH_TOKEN`, from `claude setup-token`;
   - `GH_TOKEN`, a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new) with access to public repositories only and no further permissions. It is used to read them: without a token GitHub takes 60 requests an hour, which a few reviews use up.
2. `docker compose up -d --build`. It starts again with the machine, and `docker compose logs -f` shows what it does.

The volume `state` holds the toolchains, the cache of Lake, a record of each review, and the log. It can be deleted while the server is stopped.

## Its log

What the server does and what goes wrong is kept in `/state/logs/server.log`. Once that is larger than `megabytes` in [`config.toml`](config.toml) says, it becomes `server.log.1`, in place of the one before, and a new one is begun. Each line is a JSON object with `@timestamp`, `level`, `logger` (the part of the server), `message`, and, while a request is worked on, `job`, `kind`, `repository`, `number` and `attempt`. The level is `WARN` for failures that are reckoned with, such as a build or a model that fails, and `ERROR` for unexpected ones. If Lean or a model failed, `output` has what it said, not only its end; only beyond a million characters is the middle left out. Credentials of the server are blotted out.

```bash
logs() { docker compose exec -T server cat /state/logs/server.log; }
logs | jq -r 'select(.level != "INFO") | [."@timestamp", .repository, .number, .message] | @tsv'   # what went wrong
logs | jq -r 'select(.repository == "Foundation" and .number == 123) | .message, .output // empty'   # one pull request
```

`docker compose logs` shows the same entries without `output` and the other details, and only of the container there is now.

## Security

A pull request can contain anything, and Lean runs code while it compiles. So Lean and the model each run in a sandbox of their own:

| part | network | credentials |
| --- | --- | --- |
| server | yes | the queue, the handing over, the model, reading GitHub |
| model | yes | its own |
| Lean on a pull request | none | none |

For a dependency update, the pins on its branch are fetched and the dependencies built with network access, but nothing else of the branch: it is refused if it changes more than the pins, `forgive.yml` and the library, whose code is built like that of any pull request.

When `main` is merged into a pull request, only `main` is built with network access. A pull request that changes the pins is refused.

The model can only read the workspace, and uses Lean through a socket. The server decides what is "checked by Lean", never the model. A pull request that sets out to deceive this check can: the label helps the reader of a change, and proves nothing about it.

The sandboxes are made with `bwrap`. For an ordinary user to make one inside a container, [`compose.yaml`](compose.yaml) turns off the system call filter of Docker and its masking of `/proc`. In return the container has no capabilities, cannot gain privileges, is read-only, and does not get the socket of Docker. A hole in the kernel is still a way out, so do not run it on a machine whose other contents matter more than that risk.

## Changing it

Merging deploys nothing. Run `bun run check`, then `docker compose up -d --build`; add `docker compose build --pull --no-cache` before it to take the security fixes of Debian. The Lean tools are fixed in `lean-tools/uv.lock`; renew them with `uv lock --upgrade` there.
