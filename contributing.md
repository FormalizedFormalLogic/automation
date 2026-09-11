# Contributing

How a change lands: the flow to the main branch, PR and commit titles, the checks that run before submission, and how AI involvement is disclosed. For the conventions of the Lean sources themselves, see [style.md](./style.md) and [refactoring.md](./refactoring.md).

Items marked 🤖 are especially directed at AI coding agents.

## How changes land

All changes to the main branch go through GitHub pull requests. PRs are always squash-merged, so the PR title becomes the commit message on the main branch — hence the title convention below.

Everything under version control is written in English: PR titles and bodies, commit messages including their trailers, issues, review comments, and the documents in the repository.

## PR titles and commit convention

PR titles are in the usual conventional-commit form:

```
<type>(scope): <subject>
```

`<type>` is one of the following (do not use `feat`):

| type | meaning |
| --- | --- |
| `add` | new results, definitions, theorems |
| `fix` | fixing something misformalized |
| `refactor` | renaming/organizing; existing facts essentially unchanged |
| `doc` | documents |
| `ci` | GitHub Actions |
| `chore` | other maintenance (e.g. version-up) |

`scope` is optional; specify the affected module (`FirstOrder`, `Modal/Kripke`, …) if needed, following precedents in `git log --oneline`.

For `<subject>`, name one representative result of the PR; no verb phrases like "formalize the …" — write "Strict arithmetical hierarchy theorem", not "formalize the strict arithmetical hierarchy theorem".

## PR bodies

🤖 **Keep the body short.** Two or three sentences: where the result comes from, and what it says. State the main definition or theorem and the hypotheses that matter.

Do not list the declarations the PR adds, do not reproduce build output, and do not include a checklist of the pre-submission checks — CI re-runs them, so a claim that they passed adds nothing.

```
Ported from [AlphaCentauri](https://github.com/FormalizedFormalLogic/AlphaCentauri).

`StrictHierarchy Γ s φ` — the prenex `Γ`-formulas of level `s`, a `Δ₀` matrix beneath
alternating quantifier blocks. Closed under negation (exchanging polarity), rewriting, and
raising the level; for `𝗜𝚺 s ⪯ T`, every `Hierarchy Γ s` formula is `T`-provably equivalent
to one.
```

**When an issue tracks the work, close it from the PR.** Put a closing keyword (`close #555`) at the top of the body, and assign yourself the issue when you start (`gh issue edit 555 --add-assignee @me`). Search for a candidate before opening the PR — `gh issue list --state open` — rather than leaving the link to be made by hand later.

## Before submitting

- The affected modules build with `lake build`, with no errors or warnings (including remaining `sorry`).
- 🤖 Run the project's axiom audit and confirm it passes. It checks sorry-freeness and the axiom allowlist across the project, and CI re-runs it on every PR — a failing audit blocks the merge.
- Regenerate the root module that imports every file, so that a newly added file is actually built.
- If you added entries to the bibliography, run the project's formatting step for it. Keys follow the AMS (MathSciNet/MRef) convention (`Bek90`, `AB05`, `JdJ98`); do not hand-tune them, take whatever the formatter produces. When a key changes, rename the corresponding PDF alongside it.
- 🤖 No development-time artifacts survive in the code — plan references, issue numbers, step numbers, stale skeleton-era comments. See [style.md](./style.md#stale-comments-and-planning-artifacts).

The exact commands differ per project and are recorded there; this document only says which checks are expected.

## After submitting

🤖 **Merging is the maintainer's decision.** An agent proposes the pull request and stops there: it does not merge, does not close, and does not delete branches or worktrees — including ones that look abandoned or that carry no commits. Report what was done, on which branch, and wait.

## Disclosing AI involvement

🤖 Whenever an AI agent was involved in producing the changes — fully generated or merely assisted — this must be disclosed in the contribution itself:

- every commit created with an AI agent carries a co-author trailer naming the agent — not the model behind it, since model names turn over quickly:
  ```
  Co-Authored-By: Claude <noreply@anthropic.com>
  Co-Authored-By: Codex <noreply@openai.com>
  ```
- the pull request discloses it as well: through a label the project keeps for the purpose (`AI-assisted`) where there is one, otherwise in natural language in the body. Do not do both — a repository whose PRs are labelled does not repeat the disclosure in prose.

## Reference PDFs

PDFs of the papers being formalized live outside version control, named after their bibliography key (`<key>.pdf`). Adding a paper means adding its bibliography entry and naming the file after the resulting key.

Unpublished or informal material (personal notes, blog posts, repository memos) is kept separately and does not go into the bibliography.
