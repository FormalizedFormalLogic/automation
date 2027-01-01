# automation

What the FormalizedFormalLogic projects share for working with AI agents: the directions the agents follow, and the automation of checks, reviews and dependency updates, as it is set up.

Agents start from [`AGENTS.md`](AGENTS.md), which says what to read for which task.

- [`directions/contributing.md`](directions/contributing.md): issues, pull requests, review
- [`directions/style.md`](directions/style.md): how code is written
- [`directions/refactor.md`](directions/refactor.md): how existing code is improved
- [`directions/organize.md`](directions/organize.md): how the files of an external repository are organized before a project takes it in
- [`directions/review.md`](directions/review.md): what the automated review reports

Rules specific to one field extend `style.md`:

- [`directions/firstorder/style.md`](directions/firstorder/style.md): first-order logic
- [`directions/arithmetic/style.md`](directions/arithmetic/style.md): arithmetic
- [`directions/settheory/style.md`](directions/settheory/style.md): set theory
- [`directions/modal/style.md`](directions/modal/style.md): modal logic

## Taking in an external repository

A repository written elsewhere is organized before one of the projects takes it in. Give the agent that works on it, whether the author's or ours, this instruction, with the project in question:

```
Organize the directories and files of this repository so that FormalizedFormalLogic/AlphaCentauri can take it in, following the directions in https://github.com/FormalizedFormalLogic/automation. Start from its AGENTS.md.
```

## Workflows

A project calls a workflow from here instead of keeping its own copy.

- [`pr-title.yml`](.github/workflows/pr-title.yml) checks the title of a pull request. The script behind it is [`scripts/check-pr-title.py`](scripts/check-pr-title.py).

```yaml
name: PR title

on:
  pull_request:
    types: [opened, reopened, edited, synchronize]

permissions:
  contents: read

jobs:
  pr-title:
    uses: FormalizedFormalLogic/automation/.github/workflows/pr-title.yml@main
```

- [`update-deps.yml`](.github/workflows/update-deps.yml) moves the dependency pins of a project, on one branch behind one pull request labelled `update-deps`, and queues its merge, which GitHub performs once the required checks are green. A requirement in `lakefile.toml` that follows `master` or `main` is updated, and one pinned to a release tag moves with the toolchain. If none follows a branch, the toolchain is the latest stable release of Lean, never a release candidate, as soon as every pinned requirement has a tag for it. With `merge: false` under `with:`, the merge is left to a human. Pushes made without the organization's GitHub App (`BOT_APP_ID`, `BOT_APP_PRIVATE_KEY`) start no checks.

```yaml
name: Update dependencies

on:
  schedule:
    - cron: '0 */6 * * *'
  workflow_dispatch:

concurrency:
  group: update-deps-branch
  cancel-in-progress: false

permissions:
  contents: write
  pull-requests: write

jobs:
  update:
    uses: FormalizedFormalLogic/automation/.github/workflows/update-deps.yml@main
    secrets:
      BOT_APP_PRIVATE_KEY: ${{ secrets.BOT_APP_PRIVATE_KEY }}
```

## Review

A pull request labelled `statement-formalized`, `proof-formalized` or `refactor` gets an automated review as soon as it is not a draft: when it is opened, or when it is marked ready for review. What is reviewed is its own diff, also if it is based on the branch of another pull request; when its base becomes another branch, it is reviewed again. A later review takes over the points of earlier ones that are still open: those that still hold are made again, beside the new ones, and the others are named with why; their old threads are resolved once it is posted. Any other review is started by commenting `@ffl-automaton review` on the pull request, for those with write access. It is in the language that [`REVIEWER-LANG.json`](REVIEWER-LANG.json) gives for the author of the pull request, `en` or `ja`, and in English for anyone not listed there. `@ffl-automaton review en` or `ja` asks for a certain one. The check "AI review" on the pull request shows whether it is waiting, running or done; it never fails because of what the review says. The rest of the comment, on other lines, is taken as a message to the reviewer: what to look at, or what you think should change. What it proposes is built with Lean first. If Lean cannot be used, because the pull request changes the dependencies or does not build, nothing is posted, and the check says that the review is on hold. It is tried again whenever something is pushed, and done once the pull request builds. Answering a point with `@ffl-automaton apply` has it done, built and committed to the pull request. What else you want done with it can follow the command, on the same line or on others, as in `@ffl-automaton apply Also add the corollary for 𝗣𝗔`; it is part of the same commit, and where it differs from the point, it wins. Answering it with `@ffl-automaton reject`, and the reason after it, resolves the thread, and later reviews in all projects take the reason into account. The reply is the only record of it: edit it to change the reason, or delete it to have it forgotten.

- [`worker/`](worker/README.md), on Cloudflare, receives the comment and posts the review.
- [`server/`](server/README.md), on a machine of ours, does the review. The two are connected by a queue.

## Dependency updates

When the checks of the pull request that `update-deps.yml` opened fail, the project is repaired by the same worker and server, without being asked: they commit to its branch what builds with the new dependencies, and it merges itself once the checks are green, unless its merge was left to a human. The check "AI repair" shows how far that is. If a dependency has to be repaired first, nothing happens until the next update. If it cannot be done, a comment says so, and running the failed checks again has it tried again.

## Merging

Queueing a pull request, or enabling auto-merge on it, says that it is finished. If it then cannot be merged, because it conflicts with `main` or its checks fail in the merge queue, the same worker and server merge `main` into its branch, repair what that breaks, and queue it again. Nobody is asked before that, and nobody looks at the result: a comment says what was changed. The check "AI merge" shows how far it is.

To stop it, take the pull request out of the queue or turn auto-merge off. If it cannot be done, a comment says so, and queueing the pull request again has it tried again. Pull requests from forks, and those that change the dependencies or `.github/`, are left to a human.

## Changing the directions

An issue here with the label `update-direction` gets a pull request by itself, made by the same worker and server, unless somebody is assigned to it. A human reviews and merges it.

## License

[Apache-2.0](LICENSE)
