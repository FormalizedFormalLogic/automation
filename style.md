# Coding Style

Coding conventions for formal proofs in the FormalizedFormalLogic projects. The guiding principle: proofs are read and maintained by humans, so write them the way the human maintainers read them.

As a baseline, follow the [Mathlib style guide](https://leanprover-community.github.io/contribute/style.html) (line length, indentation, spacing, naming, calc/tactic formatting, etc.). This document only records what is specific to these projects; where it differs from the Mathlib guide, this document takes precedence. For more detailed coding and refactoring conventions, also see [refactoring.md](./refactoring.md); for how a change is submitted, [contributing.md](./contributing.md).

Human contributors need not follow this document to the letter — treat it as a description of the house style. 🤖 AI coding agents should follow it as closely as possible, especially the items marked 🤖: machine-generated proofs tend to drift toward a verbose, defensive style, and those items exist to counteract that drift.

## General conventions

- Omit type annotations that are trivially inferred.

- Do not introduce implicit variables ad hoc in lemma statements. Declare them with `variable` in a `section`, and cut a new `section` when the context changes, rather than keeping one giant file-wide block.

- **Binders repeated across several declarations are factored into a `variable`.** When `{y₁ z₁ y₂ z₂ a : γ}` appears on three consecutive lemmas, it belongs in a `variable` for the surrounding `section`, not copy-pasted onto each. Cut the `section` so that the `variable` covers exactly the declarations that want it.

- **Explicit universe arguments are allowed.** Writing `complete.{0}` or `foo.{u}` at a use site is not a workaround; where elaboration stalls on an ambiguous universe, pin it down explicitly instead of restructuring the statement around the inference.

**Quantify over universes with `Type*` wherever it typechecks.** There is one situation where it does not: a universe variable that occurs only in a *hypothesis* and not in the conclusion cannot be generalized, because nothing at the use site determines it and elaboration fails with "contains universe level metavariables". Such a statement keeps a concrete `Type`:

```lean
-- The universe of `V` appears in the conclusion, so generalize it.
theorem models (h : T.ProvablyFunctional f) (V : Type*) [ORingStructure V] … : …

-- The universe of `V` appears only in the hypothesis, so it stays `Type`.
theorem of_models (h : ∀ (V : Type) [ORingStructure V], …) : T.ProvablyFunctional f
```

The concrete form is also the weaker hypothesis and therefore the easier one to supply.

## Proof style

Overall: construct terms directly when the type determines them, and hand the residue to automation — rather than opening holes in the goal and filling them one by one.

🤖 **Prefer direct term construction over `refine … ?_`.**

```lean
-- Avoid:
refine ⟨n, ?_, ?_⟩;
. exact hn;
. exact hn.le;

-- Prefer:
exact ⟨n, hn, hn.le⟩;
```

🤖 **Prove an existential with `use`, and split what remains with `and_intros`** — not by mixing `?_` holes into an anonymous constructor. Give the witness to `use`, break the residual conjunction with `and_intros`, and discharge each goal under its own focus dot:

```lean
-- Avoid:
refine ⟨f x, hf x, ?_⟩;

-- Prefer:
use f x;
and_intros;
. exact hf x;
. simpa using hg x;
```

`and_intros` is also what splits a nested conjunction: not `refine ⟨?_, ⟨?_, ?_⟩, ?_⟩`, and not repeated `constructor`.

A hole-free anonymous constructor (`exact ⟨x, hx, hx.le⟩`) is not affected by any of this — what these rules forbid is the `refine … ?_` shape.

Reserve `refine` for components that genuinely need tactic work — and never write bound variables inside it:

```lean
-- Avoid:
refine ⟨hd, fun x hx => ?_⟩;

-- Prefer:
and_intros;
. exact hd;
. intro x hx;
  …
```

🤖 **Introduce binders with `intro`, never with a lambda wrapped around a tactic block.** A proof reads as a sequence of tactics; a lambda in front of `by` hides its first step.

```lean
-- Avoid:
exact fun y hy ↦ ha y (lt_of_lt_of_le hy hb);
have h : ∀ t, P t := fun t ↦ by simpa using hq t;

-- Prefer:
intro y hy;
exact ha y (lt_of_lt_of_le hy hb);
have h : ∀ t, P t := by
  intro t;
  simpa using hq t;
```

This is not in tension with [refactoring.md](./refactoring.md)'s "Redundant Terms" entry, which replaces `by intro x y; exact t` with `fun x y ↦ t`: that rule applies when the body is a *term*, and this one when the body is a *tactic block*. A lambda whose body is a term stays a lambda.

There is one exception. A `structure` field whose type begins with an implicit binder — `func' : ∀ {k} (f : L.Func k) (v : Fin k → M), …` — cannot be introduced this way, because `intro f v` names the implicit arity `k` as `f`. Write those fields as `fun f v ↦ by …`.

🤖 **Use `by_contra!` rather than `by_contra` followed by `push_neg`.** The negation is pushed for you, and the hypothesis lands in the form the rest of the proof wants.

**Use `obtain` actively when extracting witnesses from existential hypotheses** (`obtain ⟨n, hn⟩ := exists_bound f`). For other pattern decomposition, `rcases`/`rintro` are equally fine.

🤖 **Use `show` only when the goal unfolds non-trivially.** Restating a goal that is already displayed in the needed form is noise.

🤖 **Avoid `Or.inl` and `Or.inr`.** A disjunctive goal is entered with `left`/`right`, or closed outright by `tauto` or `simp`. The constructor names say nothing about which disjunct is being proved; the tactics do.

**Prefer term-mode pattern matching for structural inductions**, or `induction` with a `<;> simp`-style batch discharge:

```lean
theorem Even.add_two : Even n → Even (n + 2)
  | zero      => …
  | add_two h => …
```

When running an `induction`, try `grind` or `simp_all` on the trivial cases (base cases, plain recursive cases) before writing them out — they usually close, and a case that closes in one tactic should not be spelled out.

**Chain equalities and inequalities with `calc`.** A run of `have`s that walks a term to its final form one rewrite at a time hides the chain it is computing; `calc` shows it. A nineteen-line `have` cascade establishing `a = b` is a `calc` block.

🤖 **Lean on automation for the final assembly.** State the few needed facts as `have`s and pass them to a tactic (`grind`, `simp`, a domain prover like `cl_prover`) instead of hand-chaining compositions:

```lean
-- Prefer:
have h₁ : P ↔ Q := …;
have h₂ : Q ↔ R := …;
grind;

-- Avoid:
exact step1.trans <| step2.trans <| step3.trans step4;
```

🤖 **Keep proofs short.** A tactic block beyond roughly thirty lines wants structure: name the intermediate facts as `have`s, and state each one so that the block reads as a sequence of steps. Promote a step to a stand-alone lemma only when it will be used more than once — a `private` lemma with a single use belongs inside the proof that uses it (see [refactoring.md](./refactoring.md#lemmas-and-definitions)).

🤖 **Do not bundle lemmas into a `structure … : Prop` for convenience.** It is justified only when three or more properties must travel together as the hypothesis of a mutual or nested induction; otherwise state separate lemmas.

**When proving several equivalences at once with `List.TFAE`, do not refer to them by index** (`foo_TFAE.out 1 0`) from other proofs: the indices break as soon as the list is reordered. Cut the individual implications out as named lemmas instead.

## Tactic layout

🤖 **End tactic lines with `;`, actively.** A line that is a complete tactic invocation carries a trailing `;`, so where one tactic ends is visible without tracing the indentation — and a line that lacks one is thereby marked as continuing:

```lean
theorem foo (h : ∃ n, P n) : Q := by
  obtain ⟨n, hn⟩ := h;
  induction n with
  | zero => simpa using hn;
  | succ n ih =>
    rw [succ_eq];
    exact ih hn;
```

Do not add it to a line ending in `:= by`, `with`, or an opening bracket; to the non-final lines of a tactic that wraps across several lines; to a case header that opens a multi-line block (`| succ n ih =>`); to term-mode code, including equation-compiler branches; or to a tactic embedded in a term (`(by simp)`).

This is a deliberate house convention, not an accident of whoever wrote the file. 🤖 Do not strip the semicolons in the course of an unrelated refactor, and do not "clean them up" because Mathlib does not use them — where this document differs from the Mathlib guide, this document wins.

**Focus dots are `.`, not `·`.** Both parse; the ASCII form is the house one. Existing code written with `·` is converted to `.` when it is touched for other reasons.

**Indent a continued signature by two spaces.** When a declaration signature spans several lines, the first level of continuation is indented **two spaces** from the declaration keyword (`lemma`/`theorem`/`def`). This applies to the branches of a `↔`/`→` broken across lines, to binders placed on their own lines, and to a `: …` result line. The one exception is a single binder (or result type) that is itself too long: its inner continuation may be indented one further level.

```lean
-- Avoid (four-space, staircase indentation):
lemma foo_bar_indep {A : Baz α} (hA : A.Cond) :
    P (f a b) A ↔
      P (f a' b) A := by

-- Prefer:
lemma foo_bar_indep {A : Baz α} (hA : A.Cond) :
  P (f a b) A ↔
  P (f a' b) A := by

lemma exists_equiv_of_indep
  (hindep :
    ∀ {κ : Type u} [Nonempty κ] (M : Model κ α) [M.IsFoo] (r : M.World) (o o' : α → Prop),
    Q (M, r, o) ↔ Q (M, r, o')
  )
  : ∃ C', Cond C' ∧ Rel C C' ∧ C'.small ⊆ C.small := by
```

## Namespaces and `open`

**Open a namespace instead of repeating its prefix.** A file that writes `Entailment.WeakerThan.ofSubset`, `Entailment.by_axm`, `Entailment.Consistent` opens `Entailment` once and drops the prefix. 🤖 Conversely, once a namespace is open, do not write the prefix anyway: with `open LO.Entailment` in effect it is `K_left`, never `Entailment.K_left`. Note that the scope of an `open` ends with its enclosing `namespace`/`section`, so the same file may need it more than once.

When a wholesale `open` would make a name ambiguous, open selectively rather than giving up:

```lean
-- `Semantics.models_iff` would shadow `FirstOrder.models_iff`.
open Semantics (modelsSet_iff)
```

Inside a `namespace`, an `open` of a name that resolves both relatively and at the root is ambiguous and the linter says so; write the intended one in full (`open _root_.FFL.Entailment`).

**`scoped` notation defined in another file needs `open scoped Ns` at the use site**; a plain `open Ns` does not bring it into scope.

## `Iff` lemmas used in one direction

When call sites reach for `.mp` or `.mpr` of an `Iff` lemma, give the two directions names with `alias` and use those:

```lean
alias ⟨satisfiable_of_satisfiable_iUnion, satisfiable_iUnion⟩ := compact_cumulative
```

`(foo h).mpr <| …` in the middle of a term reads worse than `satisfiable_iUnion h <| …`, and the named direction is what a later reader searches for.

## Naming intermediate steps

🤖 Name intermediate `have`s with short positional names (`h₁`, `h₂`, …) or conventional ones (`hp`, `ih`), and let the type annotation carry the meaning. Do not give every step a one-shot descriptive compound name — it duplicates the type and goes stale under refactoring. A descriptive name is warranted only when the fact is referred to several times.

```lean
-- Prefer:
have h₁ : a ≤ b := le_of_lt hab;
have h₂ : b ≤ c := hbc.le;
exact h₁.trans h₂;

-- Avoid:
have ha_le_b_of_lt  : a ≤ b := le_of_lt hab;
have hb_le_c_weaken : b ≤ c := hbc.le;
exact ha_le_b_of_lt.trans hb_le_c_weaken;
```

## Naming declarations

A class of the arithmetical hierarchy is spelled out in a declaration's name, **capitalized, with an arabic index**: `Sigma1`, `Pi1`, `Delta0`. Never `sigmaOne`, `piOne`, `delta₀`, `deltaZero`, or a subscripted digit.

```lean
theorem eval_of_Sigma1 …
theorem models_of_Pi1 …
theorem absolute_of_Delta0 …
```

When a definition formalizes a named notion from the literature, take the name from there (`Cut`, `EndExtensionOf`), not from a description of the Lean encoding.

**Elsewhere, use the name this project gives a notion, not the source paper's notation.** A paper's `GLα X` is whatever the repository calls it (`LogicGLAlpha X`); customary abbreviations that the repository itself uses (`GL`, `D`, `S`) need no translation. The one place the source's spelling belongs is the docstring of the definition itself, which may record it ("also known as `GLLin` or `K4.3W` in Sambin–Valentini").

## Variable naming

Formulas and the objects around them take fixed letters, so that a reader can tell what a variable ranges over without looking it up. Modal and propositional logic:

| kind | letters |
| --- | --- |
| propositional variables | `a`, `b`, `c`, … |
| formulas | `A`, `B`, `C`, `D`, … |
| lists / finite sets of formulas | `Γ`, `Δ` |
| sets of formulas | `X`, `Y`, `Z` |

Never use Greek letters (`φ`, `ψ`) or late-alphabet capitals (`P`, `Q`) for modal formulas — those namespaces are taken. Within a proof, introduce formulas in order (`A`, `B`, `C`), without skipping letters.

First-order logic and arithmetic:

| kind | letters |
| --- | --- |
| formulas | `φ`, `ψ`, `χ` |
| sentences | `σ`, `π` |
| sequents, lists of formulas | `Γ`, `Δ` |
| theories | `T`, `U` |
| entailment / proof system | `𝓢` |

Sequents (`Γ ⟹ Δ` and similar) are named `S`, `S'`, `S₁`, … . Do not rename this to `Sq` to dodge a perceived clash with a logic named `S` (as in `LogicS`): the proof-calculus notation always encloses the logic name in brackets (`⊢ʰ[GL]`, `⊢ᵍ[S]`), so a bare variable `S` never collides with it.

Labelled formulas (`x ∶ A`, the type `LabelledFormula`) take the corresponding letter with an `ℓ` prefix: a labelled formula is `ℓA`, `ℓB`, … , and a `Finset`/`List` of them is `ℓΓ`, `ℓΔ`. The prefix is what distinguishes them from the plain `A`/`Γ` of the label-free calculi, which appear alongside them wherever the two are related.

Kripke semantics: worlds are `x`, `y`, `z`, `w`, `v`, `u`. When building one model out of another, index the new model by `Model.World` rather than reintroducing a `κ : Type u`.

Membership in a logic is stated as `provable_*` (e.g. `provable_axiomD`), not `mem_*`.

## Comments and docstrings

All comments and docstrings are written in English. So is everything else under version control: `README`s, contribution guides, agent and skill definitions, commit messages and their trailers, pull request titles and bodies, issues, and review comments.

🤖 Keep comments minimal. A docstring explains only what the statement says — not the proof strategy. Do not annotate individual `have`s with comments restating them. An inline comment is justified only for what the code cannot express (an elaboration pitfall, why a natural alternative fails), in about one line. Long "Implementation notes" sections are unwanted; if the design needs that much explanation, restructure the proof instead. A proof sketch inside the proof body is warranted only when it will genuinely help someone writing a neighbouring proof.

**Keep docstrings informative, not redundant.** A docstring states only what its declaration says, never how or why its proof works. Omit it when it would merely repeat or paraphrase the declaration, unless a citation or a genuinely useful statement-level explanation remains. Do not add prose merely to say that a result is routine, or that it has no source.

🤖 In particular, **do not attach a docstring to every declaration**. Machine-written code drifts toward one docstring per lemma, each restating its statement in English; that is noise, and it is removed when found. What earns a docstring is the module (a few lines), a main theorem, and a key definition whose intent the statement does not convey.

**In prose, write mathematics in TeX and Lean in backticks.** This covers docstrings, pull request bodies, issues, and review comments. A hierarchy class is `$\Pi_{m + 1}$`, not the Lean notation `𝚷-[m + 1]` and not `𝚷ₘ₊₁`; Lean identifiers stay in backticks as code. The Lean notation is for the sources, where it is code.

Module docstrings must be placed before `@[expose] public section`.

### References and citations

When a definition or theorem formalizes a result from the literature, add the source to the project's bibliography and cite it in the docstring, so a reader can find the informal counterpart. A key used in a docstring must have an entry in the bibliography, added in the same pull request.

Citations go at the end of the docstring as a list, one line per BibTeX key, of the form `- [key, kind number]` — even for a single citation. Do not embed them in running text, write `**Corollary 41(i) in [AB05]**:`, or spell out author names, years, titles and journals. Several results from the same key stay on one line:

```
- [AB05, Corollary 42]
- [VS83, Theorem 10, Theorem 11(b), Theorem 11(c)]
```

If you find a bare year or author name in a docstring, look the work up in the bibliography and replace it with the key. If no entry corresponds, leave it as plain prose without brackets.

**Cite definitions (`def`, `inductive`, `structure`, `abbrev`) and `theorem`s.** Supporting lemmas do not each need a citation — a source repeated on every small closure or rewriting lemma is noise, not attribution.

The alternative placement is a `## References` section at the end of the module docstring, collecting the keys the module draws on:

```
/-!
# Strict arithmetical hierarchy

…

## References

- [HP98, 0.30, Lemma I.1.69]
-/
```

Prefer that form when the declarations themselves carry no docstrings.

🤖 **For proofs submitted by AI agents, citations are mandatory** at the granularity above: every non-trivial definition and theorem must point to its source in the literature, whether through its own docstring or through the module's `## References`. When none exists — folklore, a routine technical bridge, original to this formalization — omit the docstring instead, unless a genuinely useful statement-level explanation remains. Never write prose whose only content is that the result has no source.

A declaration that combines two sources cites both, one line per key. Cite the definition a declaration actually formalizes, not the nearest one: if the local definition adds a condition to the one in the source, say which source the condition comes from as well.

### Stale comments and planning artifacts

🤖 Code and docstrings must not reference development-time artifacts: plan steps ("see plan Step4 §3"), issue numbers, bare step numbers, section/line labels (`§2`, `L4-1`), or the implementation status of another file ("even while Step 2 is incomplete…"). Fine as working memos, but remove or rewrite them into self-contained explanations before submission. `grep -n "see plan\|issue #\|Step [0-9]\|§[0-9]\|L[0-9]-[0-9]"` helps find survivors; note that `§` inside a citation list entry is legitimate.

🤖 Likewise remove skeleton-era comments (e.g. "most lemmas below are stated with `sorry`") that contradict the finished code.

## The `grind` tactic

Attach `@[grind]` to lemmas and definitions that plausibly help `grind` close goals, choosing a direction (`@[grind =>]`, `@[grind .]`) where it matters. 🤖 Do not attach it mechanically to every declaration. The post-hoc form `attribute [grind] name₁ name₂ …` is also acceptable. Inside proofs, try `grind` before settling on a longer tactic sequence.

## No `sorry`

`sorry` is never acceptable in submitted proofs. CI runs the project's axiom audit, which fails the build on any remaining `sorry` (as well as on axioms outside the allowlist) — a proof left in a skeleton state cannot land. If a proof is incomplete, keep it out of the PR rather than submitting it with `sorry` placeholders.

A project may go further and forbid `sorry` outright, declaring an unproved statement as a named `axiom` recorded in an allowlist instead; that is the project's own convention and belongs in its `docs/conventions.md`.

🤖 **Do not paper over an unfinished proof.** Neither `native_decide`, nor a fresh `axiom` introduced to make a build pass, nor a statement weakened until it becomes provable is an acceptable substitute for `sorry`. An unproved statement is reported as unproved.

## `set_option`

Whenever you use `set_option` (including the single-declaration form `set_option foo false in`), always add a comment explaining the intent: which option is changed, why, and for which declaration. The comment must make clear to a later reader that the option change is deliberate, not a workaround left behind by accident. For example, when suppressing a linter warning:

```lean
-- Intentionally kept as a global simp lemma; scoping it would break implicit uses elsewhere.
set_option warning.simp.varHead false in
@[simp] lemma eq_zero : n = 0 := by cases n; omega
```

The same holds for any other mechanical suppression of a diagnostic: a warning is fixed rather than silenced, and where it genuinely must be silenced, the reason is recorded at the point of suppression.

**`set_option maxHeartbeats` must not be used actively.** 🤖 In particular, do not raise it to push a proof through — needing it is a sign the proof is in an inefficient form. If a proof only works that way, refactor until the option is unnecessary: extract lemmas, narrow `grind`/`simp` sets, avoid computationally heavy definitions.
