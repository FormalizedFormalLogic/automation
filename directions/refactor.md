# Refactoring

What to watch for when improving code that already compiles. The target is [style.md](./style.md). This document says when to refactor, what must not change, what to look for and in what order. How the change is submitted is in [contributing.md](./contributing.md).

## Scope

- **No issue is needed** for refactoring, simplifying proofs, modest generalization, relocation, renaming or documentation. Open a `refactor` pull request, which is the record, from a branch made [as usual](./contributing.md#branches).
- **What counts is whether the mathematics was already there**, not whether names or paths move. A definition or theorem that adds a capability `main` did not have is new mathematics, and needs an issue.
- **Refactor what you are already touching, and stop there.** A pull request that proves a theorem does not also reorganize the file it lives in: the reviewer can no longer tell the new from the moved. A larger cleanup, or a refactor that is a prerequisite, is its own pull request.
- **One topic per refactor.** Renaming a family of lemmas and shortening unrelated proofs are two.
- **Start from code that builds.** If the target has errors, stop and report instead of refactoring a moving target.

## Never change what is proved

A refactor is reviewed on the promise that the results are the same. Breaking it silently is the worst thing a refactor can do.

- Do not weaken, strengthen or restate a declaration in passing, and do not add an `axiom`.
- **A deliberate generalization is announced** in the pull request, with the old statement and the new one.
- **Compare `#check @name` before and after** whenever binders move into a `variable`, a `section` is merged, or an instance is dropped. Implicit arguments and instances change without any error, and for an `axiom` the change can make it false: see [style.md](./style.md#axioms-stand-for-known-theorems).
- **If a cleanup turns out to need new mathematics, stop** and say so.
- **If you find a wrong statement**, report it. Correcting it is a `fix`, not a `refactor`.

## Priorities

1. The essential structure is as simple as possible.
2. Code and tactics are readable.
3. The code is short.

They are in this order. Fewer lines do not justify a proof that is harder to follow, and a tidier proof does not justify a definition that should not exist. Work from the top as well: polishing a lemma that is then deleted is wasted.

## What to look for

Go through these over the whole target, not only where you noticed a problem. **When you find one defect, look for every other instance of it.**

### Duplicates

Lean reports a duplicate only when both copies are imported together under the same name. The rest have to be searched for.

- **For each declaration**, `private` ones included, search Mathlib, Foundation, the sibling projects and this repository for the same content: under another name, up to unfolding, symmetry or duality, or in a more general form.
- **For each proof longer than a few lines**, search for its goal and for its key intermediate steps.
- **For each definition assembled by hand**, search for a combinator that does the assembly.
- **For each block**, search the sibling files for its distinctive identifiers. Near-copies become one lemma or one construction.
- **Within the target**, look for a theorem that is a special case of another, a `private` lemma that restates a public one, and a conjunction of lemmas that already exist.

What to do with one:

- **The upstream version wins.** Delete the local copy, use the upstream one, and adapt every call site. Leave no wrapper.
- A special case is derived from the general result, or dropped if nothing uses it.
- **A shared name is not enough.** Compare the statements. A local notion that differs from the upstream one stays, under a name that does not collide.
- A claim that something is a duplicate names the existing declaration and shows how it replaces the local one. If you have not found it, do not assert that it exists.

### Definitions

- Is it used more than once, or does it name a notion a reader will look for? If neither, write it inline.
- Can its users work with it without unfolding it? If not, a characterizing lemma is missing. Add that instead of exposing the body.
- Does it carry data that nothing constrains? Drop it.
- Is it defined through the technique that produced it, when it is a recognizable notion? Give it a definition a reader can use, and make it public.

### Lemmas

- **Fold a lemma used once into its use**, and do not keep what is obtainable from existing results in about two steps, unless it is used often.
- **Collect what is reused**, or can reasonably be packaged for reuse, and put it where its topic is.
- **Delete what nothing refers to**, after checking that it is not a main result or the `alias` with its customary name, and that it is not used implicitly, as an instance or through `@[simp]` or `@[grind]`. Building without it is the test.
- **State the stronger fact.** When a proof establishes more than its statement, make that the `theorem` and derive the original as a `lemma`, unchanged.
- **Do not hide a misplaced general lemma** by making it `private`. Move it.

### Hypotheses

Assume each hypothesis removable until shown otherwise. Each ends in one of four states:

1. **dropped**: the statement holds without it, perhaps with another proof;
2. **derived**: it follows from the others, so derive it in the proof;
3. **needed to state**: the statement does not elaborate without it;
4. **kept**: the statement is false without it, and you can give the counterexample.

"The proof uses it" is not among them. Look especially at instances that another hypothesis implies, at conditions that exclude a trivial case, and at classes stronger than the statement needs. If you can neither drop one nor find the counterexample, say so in the pull request. Remember that dropping a hypothesis changes the statement and is announced.

### Proofs

**A proof that has just started compiling is a first draft.** Before committing it, make one pass over it while it is fresh, not in a later pull request:

- delete the facts nothing uses;
- collapse a chain of `have`s that computes something into `calc`;
- replace a composition made by hand by a terminal `grind` or `simp`;
- replace non-terminal `simp` and long chains of `rw`, as described in [style.md](./style.md#rewriting);
- drop comments that restate the next line, and docstrings that restate the statement.

In older code, look also for:

- **`maxHeartbeats`**: restructure the proof until it is unnecessary.
- **`change` that crosses a definition** by accident: state the lemma it stands for.
- **Brittle brevity**: a `simpa` that closes a non-obvious goal by unfolding half the context. Making this longer is an improvement.
- **Traces of how the file was made**: the same `open`, `variable` or `namespace` repeated because files were concatenated.

### Redundant terms

| instead of | write |
| --- | --- |
| `by exact t` | `t` |
| `by`, `intro x y`, `exact t` | `fun x y ↦ t` |
| `refine fun x ↦ ?_` | `intro x` |
| `tac₁; tac₂`, or a trailing `;` | one tactic per line, no `;` |
| `refine ⟨x, ?_, ?_⟩`, each goal closed by one short tactic | `exact ⟨x, by tac₁, by tac₂⟩` |
| `refine f ?_` | `apply f` |
| `apply f`, then `exact g (h k)` | `exact f <| g <| h k` |
| `by_contra h`, then `push_neg at h` | `by_contra! h` |
| `have h := L.mp h` | `replace h := L.mp h` |
| `fun x ↦ f x` | `f` |

Similar forms are treated in the same way.

## Renaming, moving, deleting

- **No compatibility layer.** Update every use in the same pull request and remove the old name. No aliases, wrappers, forwarding modules, deprecation shims or second names for one theorem. Users of an older revision adapt when they update. The `alias` that gives a theorem its customary name, as described in [style.md](./style.md#declarations-1), is not such a second name: it is there for searching, not for compatibility.
- **Search the whole repository for uses**, including named arguments (`(x := …)`), `forgive.yml`, docstrings, and names derived from the old one. `foo_iff` and `foo_of_bar` are renamed with `foo`.
- **Moving a file** updates every import and deletes the old path.
- After adding, moving or deleting a file, regenerate the root module.
- If somebody else is working on a file you want to move, say so in the pull request rather than racing them.

## Do not trade one style for another

- **Apply a rule for its reason.** Turning `exact ⟨n, hn, hpos⟩` into a ladder of `use` and `constructor` follows the letter of "use `use`" and makes the proof worse. If a rewrite is longer and no clearer, undo it.
- **Do not replace mechanically.** The same letter or tactic may be right in one place and wrong in the next. Read each one.
- **Read the diff after a search and replace.** It also hits docstrings, titles and longer names that contain the word, and leaves phrases that say the same thing twice.
- **Keep customary mathematical notation** where a uniform renaming would make it harder to read.
- **Leave alone what is only a matter of taste.** A difference that [style.md](./style.md) does not decide is not a reason for a change.

## Reporting

State in the pull request:

- the size of the relevant code before and after, in lines and as a percentage;
- what was deleted, and which existing result replaced it;
- every statement that changed, and how;
- what you left alone although a rule speaks against it, and why;
- anything that could not be checked.
