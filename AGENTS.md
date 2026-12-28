# Guide for coding agents

This repository holds what the FormalizedFormalLogic projects share for working with agents. The directions say how Lean code is written, how existing code is improved, and how work lands. Workflows the projects call are kept here as well. There is no Lean code.

You are here for one of three reasons:

- **You work in another project that refers to this repository.** Read the next three sections. This repository is read-only for you; what it should say is [proposed as an issue](#proposing-a-change).
- **You were asked to organize a repository from elsewhere** so that one of the projects can take it in. Read [organize.md](directions/organize.md), and what the next two sections name for it. This repository is read-only for you here as well.
- **You were asked to change these directions.** Go to [Editing this repository](#editing-this-repository).

## What to read

Read the whole file before starting, not only the section that looks relevant: the exceptions are stated with the rules.

| before you | read |
| --- | --- |
| write or change any Lean code | [style.md](directions/style.md), and the file of the field below |
| refactor, simplify, rename or move existing code | also [refactor.md](directions/refactor.md) |
| organize an external repository that is to be taken in | [organize.md](directions/organize.md), [style.md](directions/style.md), [refactor.md](directions/refactor.md), and the file of the field below |
| claim an issue, commit, open a pull request, or answer a review | [contributing.md](directions/contributing.md) |
| review a change | style.md, refactor.md and contributing.md, and the file of the field. In contributing.md, "Reviewing your own diff" is the checklist; [review.md](directions/review.md) says what is worth reporting and how |

| if the code is about | read as well |
| --- | --- |
| first-order syntax, theories, models | [firstorder/style.md](directions/firstorder/style.md) |
| arithmetic, arithmetized metamathematics | [firstorder/style.md](directions/firstorder/style.md) and [arithmetic/style.md](directions/arithmetic/style.md) |
| set theory | [firstorder/style.md](directions/firstorder/style.md) and [settheory/style.md](directions/settheory/style.md) |
| modal, provability, interpretability or propositional logic | [modal/style.md](directions/modal/style.md) |

A change that touches two fields takes the files of both.

## Which rule applies

From the strongest to the weakest:

1. what the user tells you;
2. the project's own `AGENTS.md` and the documents it calls binding;
3. the file of the field;
4. `style.md`, `refactor.md` and `contributing.md`;
5. the Mathlib style guide and naming conventions.

- **Neighbouring code is not on the list.** Older code does not always follow the directions. Match its names and structure, but do not copy a pattern the directions reject.
- **A rule is not a reason to widen a change.** Apply the directions to the code you write or touch, and leave the rest of the file alone.
- **Rules are applied for their reason.** Each one states it. Where following a rule makes the code worse and no exception covers the case, say so in the pull request instead of deviating silently.
- **If two rules contradict each other**, or a rule names a declaration or command that no longer exists, follow the stronger one or the code as it is, and report the problem to the user. Do not fix it here in passing.

## While you work

- **Pass the directions on.** A subagent knows only its brief. Tell it which of these files to read, by path, rather than summarizing them: a summary loses the exceptions.
- **Read them again after your context has been compacted**, before you go on writing code.
- **Check the diff against them before you finish**: for code, the sections of `style.md` on statements, definitions and proofs; for everything, "Reviewing your own diff" in `contributing.md`. A green build checks almost none of this.
- **When you save a lesson to your memory, ask whether it belongs in the directions.** Your memory helps only you; the other agents go on making the mistake, and the maintainer has to repeat the correction. A lesson belongs here if it would hold in another project or for another agent, and does not depend on the task at hand. See [Proposing a change](#proposing-a-change).
- **Do not copy rules into the project** or cite this repository in Lean code. A copy goes stale.

## Referring to this repository from a project

Put this in the project's `AGENTS.md`, and below it only what is particular to the project:

```markdown
## Directions

The directions in https://github.com/FormalizedFormalLogic/automation are binding here. Before writing Lean code, refactoring, or opening a pull request, read its `AGENTS.md`, which says which files your task needs, and then those files in full. Where they disagree with this file, this file wins.

If they are not available as a local checkout, clone the repository outside this project. If they are, bring the checkout up to date before reading, since an old one lacks the newer rules and nothing reports it: run `git pull --ff-only` in it, or, if it has local changes or is on another branch, `git fetch origin`, and read the files from `origin/main` (`git show origin/main:AGENTS.md`). If you cannot reach the repository, say so instead of guessing what it says.
```

**Refer to the repository as a whole**, never to a file or a section inside it, wherever a project mentions it: in documents, scripts, error messages and comments. Where things are in here changes often. The fixed places are this `AGENTS.md`, which leads to the rest, and the workflows and scripts a project calls, listed in `README.md`.

## Proposing a change

A lesson that belongs in the directions is proposed as an issue in this repository, whichever project you work in.

- **Search first**: the directions, and the issues here, open and closed. If the directions already say it, or an issue already proposes it, nothing is needed. If they say only part of it, or contradict it, that is worth an issue.
- **Say in the issue** what is written now, what happened, and what should change. Give it the label `update-direction`, which has the automation of this repository open a pull request for it; if you lack the permission to set labels, leave it to the maintainers. Do not open the pull request yourself.
- **Do not propose** what concerns one project only, which belongs in the `AGENTS.md` of that project. Preferences and private information of the user stay in your memory: issues here are public.

This is about the directions only. What `contributing.md` says on [what an agent may add](directions/contributing.md#what-an-agent-may-add) still holds for new mathematics and for gaps in CI or infrastructure.

## Editing this repository

- **Change the directions only when a human asks for it**, and only as far as asked. A rule you would like to have is a proposal, not an edit: see [Proposing a change](#proposing-a-change).
- **An issue labelled `update-direction` is worked on by the automation**, which opens a pull request for it, with the same label, without being asked. Leave such an issue alone unless a human gives it to you. Nobody but a human merges the pull request: that is where it is decided whether the rule is adopted.
- **Put a rule where it belongs**: what holds for all code in `style.md`, what concerns one field in the file of that field, with examples from that field only there. State each rule once and link to it from elsewhere.
- **Write a rule so that it can be applied**: what to do, why, how to check it, and when it does not hold. Add an example where the wording leaves doubt.
- **Examples in the general files are neutral**: elementary facts on numbers, sets, lists and orders.
- **Compile the examples** in one of the projects, and check that every declaration, notation and command named in a rule exists.
- **Leave out** dates, issue and pull request numbers, names of reviewers, and tables of how the projects differ.
- **Look for conflicts.** Search the other files for what the new rule contradicts, and settle it in the same change.
- **Workflows and scripts run in every project from `main`**, so a mistake breaks all of them at once. Test a change, and do not move or rename one without changing its callers.
- When a file is added, moved or renamed, update the tables above and `README.md`.
- Everything is in English. One paragraph is one line.
