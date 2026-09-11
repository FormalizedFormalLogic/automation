# Writing & Refactoring Guide

Guidelines for writing and refactoring Lean code in the FormalizedFormalLogic projects. The goal is to simplify the essential structure of the code while preserving the mathematical content and making proofs easier for humans to maintain.

As in [style.md](./style.md), these are house-style conventions rather than mathematical requirements. AI coding agents should follow them closely. For how a refactor is submitted, see [contributing.md](./contributing.md).

## When a refactor is warranted

Improving existing code — simplifying a proof, generalizing a lemma modestly, relocating, renaming, documenting — needs **no issue**. Branch from the main branch with a descriptive slug and open the pull request directly; the pull request is the record. Do not open an issue to announce a refactor.

🤖 **Refactor what you are already touching, and stop there.** A pull request that sets out to prove a theorem does not also renumber the file it lives in. Where a drive-by cleanup is genuinely warranted, it is its own `refactor` pull request.

## Reporting

After a refactor, report the size change: how many lines the relevant code went from and to, and the percentage reduction.

## Priorities

1. Keep the essential structure of the code as simple as possible.
2. Prioritize readability of code and tactics next.
3. Treat shorter code as valuable, but only after structural simplicity and readability.

## Rules

### Compress once it compiles

🤖 A proof that has just started compiling is a first draft. Before committing it, make one pass over it: collapse `have` chains into `calc` where they are computing a chain, replace hand-chained compositions with a terminal `grind`/`simp_all`, delete the intermediate facts nothing uses, and drop the docstrings that merely restate statements. Do this while the proof is still fresh, not as a follow-up pull request.

### Lemmas And Definitions

- Extract and collect lemmas that are reused multiple times, or that can reasonably be packaged for reuse.

- Avoid redundant definitions and proofs: do not introduce definitions or proofs obtainable from existing ones by at most about two layers of nesting, unless they are used repeatedly or occur frequently.

- Do not split out one-off working lemmas that are not expected to be reused. Keep them inside the proof where they are used.

- **A `private` lemma used exactly once is inlined into its single use.** This holds however substantial the lemma is: a fifteen-line satisfiability argument used once becomes a `have` inside the theorem that needs it. What survives as a separate `private` declaration is a *definition* — something that carries data, such as a `structure` instance or a theory indexed by a parameter — or a lemma with two or more uses.

- The same applies to definitions introduced for a single use. A graph formula named once and referenced once is written inline at the place it is referenced.

- **A general-purpose prelude holds no `private` declarations.** In a directory whose whole point is to be drawn on from everywhere (a `Vorspiel`-style prelude of additions to the standard library), even an auxiliary lemma is given a proper name and namespace and made public: the next file that needs it must be able to reach it.

- **The strongest statement is the `theorem`; its weaker consequences are `lemma` corollaries.** When a proof establishes more than the result it was written for, state the stronger fact as the theorem and derive the original as a `lemma` with its statement unchanged, rather than leaving the stronger fact buried in the proof.

- **A notion worth stating is public, and stated independently of the technique that produced it.** If a definition introduced to carry an induction turns out to be a recognizable mathematical notion, make it public and give it a definition a reader can use — a syntactic one over a model-theoretic one, when both are available.

- **Reuse the vocabulary the ecosystem already has.** Before introducing a theory, a notation, a definability class, or a hierarchy, check whether the upstream project of this one (for most of these repositories, Foundation) already defines it. A definition that duplicates an upstream one under a new name is a review finding. Where the upstream API is missing or awkward, say so in the issue rather than working around it locally.

### Tactics

- Avoid tactics that harm readability as much as possible, such as `rw`, non-terminal `simp`, `simp only ...`, and `simp at ...`. They may be used when avoiding them would make the proof significantly more complicated or artificial. Consider using `have ...`, `suffices`, and similar structure instead.

- Use terminal tactics such as `grind`, `simp_all`, `tauto`, and `ring` actively at the end of proofs. If a proof follows from elementary logic about simple types, consider trying `grind`.

- If a flexible tactic warning appears, such as for `simp ...`, explicitly state the simplified target using `suffices` or `change`.

- **Layout is not a refactoring target.** Trailing semicolons on tactic lines and `.` focus dots are the house style ([style.md](./style.md#tactic-layout)); a refactor neither strips them nor converts them to Mathlib's conventions. Converting `·` to `.` in code you are already editing is fine.

### Renaming, moving, deleting

- **No compatibility layer.** When a declaration is renamed, moved, or deleted, update every use in the same pull request and remove the old name. No aliases, wrappers, forwarding modules, or deprecation shims.

- When an upstream library absorbs material developed here, the upstream version wins: delete the local copy, import the upstream one, and adapt every call site, leaving no wrapper behind.

- After moving declarations between files, regenerate the project's root module (the import-all file) in the same pull request.

### Namespaces

- Nest declarations under a single `namespace` rather than repeating a prefix in each name, and open the namespaces the file uses (see [style.md](./style.md#namespaces-and-open)).

### Notation

- Use field notation whenever possible. For a term `t : TypeName` and a function `f : TypeName → Range`, prefer `t.f` to `f t`.

- Use symbolic shorthand actively. For example, `Quotient.mk s x` is long, so use `⟦x⟧` whenever possible.

### Constructivity

- Prefer constructive proofs that do not depend on `classical` whenever possible.

## Redundant Terms

The following proofs and definitions are bad examples. Rewrite them into the better forms shown below. Similar syntax should be treated in the same way.

- ```lean
  by exact t
  ```

  Prefer:

  ```lean
  t
  ```

- ```lean
  by
    intro x y
    exact t
  ```

  Prefer:

  ```lean
  fun x y ↦ t
  ```

  This applies when the body is a **term**. When the body is a tactic block, the lambda goes and the binders are introduced with `intro` instead — see [style.md](./style.md#proof-style).

- ```lean
  refine ⟨x, y, ?_, z, ?_⟩;
  . tactic1;
  . tactic2;
  ```

  Prefer:

  ```lean
  exact ⟨x, y, by tactic1, z, by tactic2⟩;
  ```

- ```lean
  apply f;
  exact g (h k);
  ```

  Prefer:

  ```lean
  exact f (g (h k));
  ```

- ```lean
  by_contra h;
  push_neg at h;
  ```

  Prefer:

  ```lean
  by_contra! h;
  ```

## Prose notes

When a proof is involved enough to deserve a prose write-up, keep the write-up and the formal proof at the same granularity: each paragraph of the note corresponds to one block of the formal proof, and the comment on that block is the paragraph's summary. Do not edit one of the two and leave the other behind.

Prose notes, plans, and progress records are development-time artifacts: they live outside the sources, and nothing in the sources refers to them (see [style.md](./style.md#stale-comments-and-planning-artifacts)).
