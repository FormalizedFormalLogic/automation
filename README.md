# automation

What the FormalizedFormalLogic projects share for working with AI agents: the directions the agents follow, and the automation of checks, reviews and dependency updates, as it is set up.

Agents start from [`AGENTS.md`](AGENTS.md), which says what to read for which task.

- [`directions/contributing.md`](directions/contributing.md): issues, pull requests, review
- [`directions/style.md`](directions/style.md): how code is written
- [`directions/refactor.md`](directions/refactor.md): how existing code is improved

Rules specific to one field extend `style.md`:

- [`directions/firstorder/style.md`](directions/firstorder/style.md): first-order logic
- [`directions/arithmetic/style.md`](directions/arithmetic/style.md): arithmetic
- [`directions/settheory/style.md`](directions/settheory/style.md): set theory
- [`directions/modal/style.md`](directions/modal/style.md): modal logic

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

## License

[Apache-2.0](LICENSE)
