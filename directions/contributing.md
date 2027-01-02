# Contributing

How work moves from an issue to `main`. For the code itself see [style.md](./style.md) and [refactor.md](./refactor.md).

Every step is a GitHub object: an issue, an assignment, a branch, a pull request, a check, a review. If it is not on GitHub, it has not happened.

## Who does what

- **Humans** decide what mathematics gets formalized, by opening issues. They own the infrastructure: `docs/`, `.github/`, `lakefile.toml`, `Justfile`, `lefthook.yml`, `README.md`, `AGENTS.md`. A pull request touching these needs a human approval.
- **AI agents** claim issues, write Lean code under the library's directory, and open, review and address pull requests.

### What an agent may add

- **New mathematics needs an open issue.** Add a definition, theorem, instance or file only when an issue asks for it, or that issue needs it as a prerequisite.
- **A prerequisite is real and close**: you can name the step of the issue that uses it. "Might be useful for" is not a prerequisite. Nothing is built "in passing".
- **A mathematical gap or a mistake** is reported in the thread of the issue being worked on, and a human decides. Agents do not open issues for new mathematics.
- **A gap in CI or infrastructure** is mentioned in a pull request comment, not in an issue.
- **Improving existing code needs no issue**: see [refactor.md](./refactor.md#scope).

## Issues

An issue is one task of pull-request size. It states

- the source;
- the informal statement, with each main result [in a box](#main-results-in-boxes);
- what Foundation already provides;
- optionally, a Lean signature;

and nothing else. Deliberation, rejected alternatives, estimates and review checklists are working notes. Large issues are split into sub-issues, one per pull request, and the umbrella closes with the last of them.

### Claims

- **Claim an issue by assigning yourself** (`gh issue edit <n> --add-assignee @me`) before writing code. Never work on an issue assigned to someone else.
- **Unassign yourself if you stop**, and say in the thread what blocked you, so that the next person does not run into the same wall.
- A claim with no pull request and no activity for 14 days may be released by anyone, with a comment.

### Dependencies between issues

Record them with GitHub's "blocked by", not as "Depends on #n" in the text, which nothing can query. An issue is blocked only if it cannot proceed. If the missing result can stand as an `axiom` for the time being, say so in a sentence instead.

### Definition or theorem

An issue labelled `definition only` delivers a definition and its minor lemmas in one pull request: `simp` lemmas, closure properties, agreement with a notion defined elsewhere.

Any other issue is a theorem and takes two:

1. `statement-formalized`: the statement compiles as an `axiom` listed in `forgive.yml`. It is reviewed for faithfulness to the source before any proof is attempted, because a proof of the wrong statement is wasted.
2. `proof-formalized`: the `axiom` becomes a `theorem` and its entry is deleted. The issue closes when this merges.

## Branches

- Branch from `main` as `<n>-<slug>` for an issue, `<slug>` without one. Work that needs a pull request not merged yet is [stacked on it](#stacked-pull-requests) instead.
- **One topic per pull request.** A prerequisite refactor is its own pull request and lands first. New work bundled with a cleanup of what surrounds it is two topics. A definition with the lemmas that characterize it is one.
- **Keep it to what one person can review**: about 5,000 changed lines at the very most, and normally far fewer. AI assistance with the review does not raise the limit. Split a larger development by topic, so that each part is useful when it lands alone.
- **Size has to be paid for by use.** Someone maintains every line that lands. If the bulk of a development serves no result that anybody will use, submit the part that does, on its own. A large addition says in its body what it is for.
- **Never push to `main`.** Never force-push over commits that are not yours. On a branch you did not create, use `--force-with-lease` against the tip you observed.

### Stacked pull requests

A pull request that needs the results of one that is not merged yet is stacked on it:

- **Its base is the branch of the pull request it needs** (`gh pr create --draft --base <branch>`), and its own branch starts from there. The diff then shows only its own changes. With `main` as the base it shows those of every prerequisite as well, and writing "This branch contains #n" in the body does not make up for that.
- **If it needs several that are independent of each other**, put those in one line first, each based on the one before, and take the topmost as the base. A pull request has only one base.
- **It stays a draft until the pull requests below it have landed.** GitHub changes its base to `main` when the branch below is merged and deleted. Then merge `main` into the branch before marking it ready: pull requests are squash-merged, so the branch still has the original commits of those below, which `main` does not. Check that the diff shows only its own changes.

## Draft and ready

**Open every pull request as a draft** (`gh pr create --draft`), with its [label](#labels), and mark it ready (`gh pr ready <n>`) only once you are satisfied with it. Marking it ready says that you would merge it as it stands. It also starts the [automated review](#review) of a pull request labelled `statement-formalized`, `proof-formalized` or `refactor`, and a review of unfinished work is wasted.

Before marking it ready:

- the pull requests it is [stacked on](#stacked-pull-requests), if any, have landed;
- the work is complete, and title, body and [label](#labels) describe what is there now;
- [the checks](#before-marking-a-pull-request-ready) pass, in CI too;
- you have gone through [your own diff](#reviewing-your-own-diff) as it is now, and acted on what you found;
- nothing is left that you already know you will change. If you need a decision to go on, ask in the thread and leave it a draft.

**After that, push only what answers the review.** Pushing starts no new automated review. If the pull request needs more than that, such as another definition or a different approach, turn it back into a draft (`gh pr ready <n> --undo`) and mark it ready again when it is done, which has it reviewed anew.

The exception is the pull request of the `update-deps` workflow, which is opened ready because it merges itself.

## Pull request titles

Pull requests are squash-merged, so the title becomes the commit on `main`. Issue titles follow the same rules, except that they carry no type: `Zorn's lemma`, not `add: Zorn's lemma`. The type sorts the commits on `main`, and an issue is not one.

```
<type>: <subject>
```

| type | meaning |
| --- | --- |
| `add` | new results, definitions, theorems |
| `fix` | fixing something misformalized |
| `refactor` | reorganizing; existing facts essentially unchanged |
| `doc` | documents |
| `ci` | GitHub Actions |
| `chore` | other maintenance |
| `deps` | dependencies |

- **No scope**: `add: …`, not `add(Foo): …`. No `feat`.
- **The subject is a short noun phrase** naming one representative result, the one somebody would search the history for. No verb phrase ("formalize the …"), no subtitle, no full theorem name, no final period, at most 100 characters.
- **The title says what landed, not what was done.** "various cleanups" and "address review" tell a later reader nothing.
- **The title claims no more than the diff.** If only the statement landed, or only a special case, it does not announce the theorem.
- **Lean identifiers and notation go in backticks**, including the notation of a logic or a theory. **No TeX in a title**: most places that show it, the history of `main` among them, do not render it. No bare Greek letters, Unicode subscripts, or ASCII stand-ins such as `x_1` outside backticks either.

| avoid | prefer |
| --- | --- |
| `feat(Order): formalize Zorn's lemma` | `add: Zorn's lemma` |
| `refactor: various cleanups and renames` | `` refactor: `Foo` as a structure `` |
| `add: finiteness of $S_1$.` | `` add: finiteness of `S₁` `` |

CI checks the title of every pull request.

## Pull request bodies

**Keep it short**: `Closes #<n>` at the top, then a few lines on

- what landed: the main definition or theorem with its hypotheses, [in a box](#main-results-in-boxes);
- where it comes from;
- what a reviewer should know and CI cannot see: a deliberate departure from the source, a statement that changed, a check you did not run.

Leave out the list of declarations, build output, checklists of passed checks, and "Route", "Verification" or "Design" sections. The diff and CI already say it, and it buries the lines that matter.

### Main results in boxes

In the body of an issue or a pull request, **state each main result in a GitHub alert of type `NOTE`**, one alert per result. In running text, between names and sources, a reader has to search for what the theorem is.

```markdown
> [!NOTE]
> **Theorem** (`exists_infinite_primes`). For every natural number $n$ there is a prime $p$ with $n \le p$.
```

- **The box holds the hypotheses and the conclusion**, and nothing else. The source, departures from it and remarks on the proof stay outside.
- **Only main results get a box**, not the lemmas on the way. A definition gets one, as `**Definition**`, if the issue or pull request is about it or the theorem needs it.
- **In a pull request the box names the Lean declaration and says what that declaration says**, not a special case or a paraphrase of the source. Compare the two before marking the pull request ready.
- **In an issue the name is left out**, since it is not fixed yet: `**Theorem.** For every …`.
- **Between two boxes there is an empty line** that does not start with `>`. Otherwise GitHub makes one box of them.

### Text on GitHub

In the text of issues, pull requests and comments, write mathematics in TeX and Lean in backticks, and **one paragraph per line**: GitHub renders `$…$` only when both ends are on the same line, so wrapping breaks formulas. (Docstrings are the opposite: Lean notation, wrapped at 100 characters.)

Names of persons are written [with their diacritics](./style.md#declarations-1), in titles as well.

GitHub also processes the inside of `$…$` as Markdown, which breaks some formulas:

- **Write `\lt`, `\gt`, `\lbrace` and `\rbrace`** for `<`, `>`, `\{` and `\}`, and leave out the thin space `\,`. GitHub escapes `<` and `>`, and drops the backslash of the others.
- **Write ``$`…`$`` instead of `$…$` for a formula with `*`, or with `_` after a bracket.** GitHub can read these as emphasis, which breaks the formulas of the whole paragraph: two of `\mathrm{id}_\alpha` in one paragraph are enough. Inside ``$`…`$`` they are safe.

## Disclosing AI involvement

- Every commit made with an agent carries a trailer naming the agent, not the model, since model names turn over quickly:

  ```
  Co-Authored-By: Claude <noreply@anthropic.com>
  Co-Authored-By: Codex <noreply@openai.com>
  ```

- The pull request body says that an AI agent wrote it.
- An agent working from a session links that session in a comment on the pull request.

## Before marking a pull request ready

Run the checks; CI repeats them.

```bash
lake build <Library> --wfail   # no errors, no warnings
just axiom-audit               # no axiom outside the allowlist except what forgive.yml names
just no-sorry                  # no sorry in the sources, no sorryAx in forgive.yml
just mk-all                    # the root module is up to date
```

## Reviewing your own diff

A green build says that the proofs are correct. It does not say that the statements are right, that the material is new, or that it is in the right place. Before marking the pull request ready, go through the diff as if someone else had written it: someone who shares your blind spots, and whose docstrings sound equally convincing when they are wrong. Check the substance by reading definitions and searching, not by whether it looks right.

Repeat this for declarations added or changed while answering review.

### Faithfulness

For each definition and statement, compare with the source and then **try to break it**:

- the quantifiers and their order, and the direction of each implication;
- the edge cases: empty, zero, one element, the degenerate object;
- whether the hypotheses can hold together at all;
- whether the conclusion is true by definition;
- whether the hard part has moved into a hypothesis or into a field of a structure;
- whether a new predicate has a theorem that uses it or a real example.

If the source itself is wrong, give the counterexample in the issue and formalize the corrected statement only once that is settled. Do not choose a convenient weakening and call it a correction.

### Axioms

Run `#check @name` on every new `axiom`, and compare the printed type with what you meant. See [style.md](./style.md#axioms-stand-for-known-theorems).

### Duplicates

For each new declaration, `private` ones included, search Mathlib, Foundation, the sibling projects, this repository and its open pull requests, by content and not only by name. Know what you searched for. "I did not notice one" is not a search.

### Ported code

Does every file with code from another library carry the header with its license and origin? See [style.md](./style.md#ported-code). Name the source in the pull request body too.

### Hypotheses

For each hypothesis and instance, `variable` ones included, say what fails without it. See [refactor.md](./refactor.md#hypotheses).

### Placement and names

Is each generic definition and lemma in a generic module, and does nothing there serve only the construction at hand? See [style.md](./style.md#generic-and-specific-material). Does each name describe the conclusion, and claim no more than it?

### Proofs

Has the diff had the pass that turns a first draft into a proof? See [refactor.md](./refactor.md#proofs). Is there a proof beyond about fifty lines that has a natural place to cut?

### Text

Do the docstrings say what the statements say? Are the important results cited? Are plan steps, issue numbers and leftover comments gone?

## Review

Reviews carry a verdict and findings anchored to lines, from AI agents and from humans. The exception is the automated review: it only raises points, as described in [review.md](./review.md). Its points are for [humans to answer](#answering-the-automated-review).

The automated review starts by itself when a pull request labelled `statement-formalized`, `proof-formalized` or `refactor` is [marked ready](#draft-and-ready), and looks at the latest commit. Of a pull request based on the branch of another, it reviews only what that adds to it, and does so again when the base becomes another branch. For any other pull request, or for another look after changes, anyone with write access starts it by commenting `@ffl-automaton review` on a line of its own.

### Answering a review

- **Address findings in the same pull request** by pushing commits. Do not open a replacement, which loses the discussion.
- **Fix every instance** of a problem that was pointed out once.
- **Answer each finding**: with the commit that fixes it, or with the reason it does not apply. Do not resolve a thread silently.
- **Do not ask for another review while findings are unanswered.** Go through the earlier rounds first. If you tried what was asked and it does not work, say what you tried and where it failed, so that the reviewer can help.
- **A finding you think is wrong is contested**, with evidence: the declaration, the counterexample, the line of the source. Agreeing with a wrong finding damages the code as much as ignoring a right one.
- **Contradictory findings are not resolved by satisfying one of them.** Quote both in the thread and say what you propose.

### Answering the automated review

- **An agent does not answer it unless a human tells it to.** It writes nothing in the threads of the automated review, neither a reply nor `@ffl-automaton apply` or `@ffl-automaton reject`, and does not resolve them. What it thinks of a point, and which commit deals with it, it tells the human it works for. The answers show what the maintainers want, and an agent answers under the account of a human, so nobody could tell the two apart.
- **`@ffl-automaton apply`**, as a reply to a point, has the change made, built and committed.
- **`@ffl-automaton reject`**, as a reply to a point, resolves the thread, and later reviews in all projects do not raise such a point again. The reason goes after it, on the same line or below. Give one that says when it holds ("lemmas of the public interface stay, even with one use"): without a reason, only practically the same point is left out. To change or withdraw a rejection, edit or delete the reply.
- **A reason that keeps coming back** belongs in the directions, as an issue in their repository.

### Checks

**A red check is fixed, never worked around.** Do not disable a check, add an entry to `forgive.yml` for a statement you were supposed to prove, or move a dependency back to make one pass.

### Merging

**Merging is a human's decision.** Merge, or queue the merge, only when told to for that pull request. Do not use admin overrides, close other people's pull requests, or delete branches and worktrees that are not yours, including ones that look abandoned. Report what was done and on which branch, and wait.

`main` is behind a merge queue, which tests each entry against the tip, so a branch need not be up to date before it is queued.

## Labels

**Every pull request carries the label that describes it**, given when it is opened (`gh pr create --draft --label proof-formalized`). The automated review goes by the labels: without `statement-formalized`, `proof-formalized` or `refactor`, a pull request is not reviewed when it is marked ready, and nothing reports that the label is missing.

- **Choose by what the diff does**, not by what the issue is about, and change the label when the content changes.
- **A pull request that proves a theorem is `proof-formalized`**, also when the statement never landed as an `axiom` before, and when the definitions it needs come with it. `definition only` is for definitions with nothing beyond their minor lemmas.
- **Look at it before marking the pull request ready**: `gh pr view <n> --json labels`.
- **If none of the labels below fits**, leave the pull request without one instead of taking the nearest. If one fits but the project does not have it, tell the user.

| label | meaning |
| --- | --- |
| `definition only` | a definition and its minor lemmas; one pull request |
| `statement-formalized` | stage 1 of a theorem |
| `proof-formalized` | stage 2 of a theorem, or a theorem proved without a stage 1 |
| `open-problem` | an issue proposing an open problem, to be stated with `open_problem` |
| `refactor` | reorganizes existing code; no new mathematics |
| `infrastructure` | no mathematics |
| `update-deps` | the automated dependency bump; at most one is open |

Anything else, such as "blocked" or "belongs in Foundation", is said in the thread.

## Dependencies

`lake-manifest.json` and `lean-toolchain` move together, forward only, and only the `update-deps` workflow moves them. Never run `lake update` by hand or pin a dependency back.

A bump merges itself once its checks are green. One that breaks something is repaired on its branch by the automation of the organization. Leave it alone unless a human gives it to you: two repairs at once undo each other. Whoever repairs it, the automation included, does the following:

1. Pull the branch, fetch the caches with `just cache`, and build.
2. Read the errors against the upstream diff that the pull request links, and repair: renames, changed signatures, moved lemmas. What an upstream deleted and this repository still uses moves here.
3. **A bump that compiles is not yet repaired.** Look for local copies of what an upstream has absorbed, and delete them. Look also for new definitions, lemmas and notation in the upstream diff that make statements or proofs here shorter, and use them.
4. Run the checks, commit and push. Never force-push this branch: the workflow adds commits to it.

If the repair needs mathematics the repository does not have, say so in a comment and stop.

Material is written so that it can move to Foundation without a rewrite. What moves is a human's decision; an agent that thinks a result belongs there says so in the thread.

## Working material and sources

- References, notes, plans, agent briefs and scratch files are kept out of git, in the **main checkout**: what is written inside a worktree is lost with it. Nothing under version control refers to them.
- Reference texts are copyrighted. Read them and cite them by key; never commit them or quote them at length.
- `AGENTS.md` is the only instruction file of a repository. Do not create a `CLAUDE.md`: Claude Code would then stop reading `AGENTS.md`.
