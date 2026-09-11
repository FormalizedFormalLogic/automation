# codestyle

House coding conventions for the FormalizedFormalLogic projects, kept in one place so that every
repository follows the same rules and a change is made once.

| file | contents |
| --- | --- |
| [`style.md`](style.md) | proof style, tactic layout, binders, namespaces and `open`, universes, naming of declarations and variables, comments and docstrings, citations, `grind`, no `sorry`, `set_option` |
| [`refactoring.md`](refactoring.md) | when a refactor is warranted, priorities, lemmas and definitions, tactics, renaming, notation, redundant terms |
| [`contributing.md`](contributing.md) | PR flow and titles, PR bodies, pre-submission checks, disclosure of AI involvement |
| [`.editorconfig`](.editorconfig) | indentation, line endings, encoding |

These documents started as
[Foundation's contribution guidelines](https://github.com/FormalizedFormalLogic/Foundation/tree/master/contribute)
(Apache-2.0) and carry the rules added since. They are the authority now: a change to the house
style is made here, not in a copy under a project's `docs/`.

## The short version

The rules that machine-written proofs break most often, in one place — each is stated properly in
[`style.md`](style.md):

- End tactic lines with `;`; write focus dots as `.`, not `·`.
- Build terms directly (`exact ⟨…⟩`); introduce existentials with `use` and split conjunctions
  with `and_intros`. No `refine … ?_`.
- Introduce binders with `intro`, not with a lambda in front of a `by` block.
- Name intermediate `have`s `h₁`, `h₂`, … and let the type carry the meaning.
- One docstring per module, main theorem and key definition — not one per lemma, and never a
  proof sketch.
- Cite the source of every non-trivial definition and theorem; where there is none, drop the
  docstring rather than saying so.
- No `sorry`, no `native_decide`, no raised `maxHeartbeats`, no new `axiom` to make a build pass.

## Using it in a project

Read these documents as written; where a project needs something of its own — a bibliography
format, an audit step, a module-system convention — it records only the difference, in its own
`docs/conventions.md`, and points here for the rest.

## Scope

These are conventions for Lean sources and for the prose that travels with them (docstrings,
pull request bodies, issues). They are not mathematical requirements. Human contributors need not
follow them to the letter; AI coding agents should follow them as closely as possible, especially
the items marked 🤖.
