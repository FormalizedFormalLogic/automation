# Coding style

How Lean code is written in the FormalizedFormalLogic projects. Proofs are read and maintained by humans, so write them the way the human maintainers read them.

The baseline is the [Mathlib style guide](https://leanprover-community.github.io/contribute/style.html) and its [naming conventions](https://leanprover-community.github.io/contribute/naming.html). This document records what is specific here, and takes precedence where the two differ. [refactor.md](./refactor.md) says how existing code is improved, [contributing.md](./contributing.md) how a change lands.

Rules that concern one field live with that field: [first-order logic](./firstorder/style.md), [arithmetic](./arithmetic/style.md), [set theory](./settheory/style.md), [modal logic](./modal/style.md). Read the ones your change touches. **The examples in this file stay neutral**: elementary facts on numbers, sets, lists and orders, never code from one field.

Each rule serves a reader. Where following one to the letter makes the code worse, the exception stated with it applies. An exception that is not stated is argued in the pull request, not taken silently.

## Files

### Layout of a file

- A file starts with `module`, preceded only by the header of [ported code](#ported-code), imports with `public import`, and puts its module docstring before `@[expose] public section`.
- The root module, which imports every file, is generated with `just mk-all`. Never edit it by hand. A file missing from it is not built, so its errors go unnoticed.
- Import the specific modules a file needs, not all of `Mathlib`. Do not add an import for something already available through another one.

### Ported code

**A file with code ported from another library says so in a header, the first thing in the file**, with the license of that library. Licenses such as Apache 2.0 and MIT require their notices to be kept, and Apache 2.0 also requires changed files to say that they were changed. The `LICENSE` of the repository does not do this, and a mention in the pull request is not part of the code.

```lean
/-
Copyright (c) 2025 Jane Doe. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Authors: Jane Doe

Adapted from `Foo/Bar.lean` in https://github.com/example/foo at commit 0123abc, with changes.
-/
module
```

- **Code is ported if it was written from the code of the source**: copied, or translated to other definitions, names or tactics, also when little of the original text is left. A proof written from a paper, or a result only known to be formalized elsewhere, is not ported, and a paper is [cited](#citations) instead.
- **Keep the notices of the source file as they are**: copyright, license, authors, and attributions to others, such as the paper or the library it was itself adapted from.
- **If the source file has no notice, do not invent one.** No guessed copyright holder, year or author. Name the license its repository states, and write only what is known: `Released under Apache 2.0 license by its authors.`, followed by the line `Adapted from …`.
- **The line `Adapted from …` names the file, the repository and the commit** it was taken from, and says `with changes` unless the code is unchanged. With several sources in one file, each has its own notices and its own line.
- **Check the license before porting**: the `LICENSE` of the source, a `NOTICE` file beside it, and the header of the file itself, which may name another one. If there is none, or it is not that of the target repository, stop and ask the user, who decides whether it is compatible and where its text goes.
- **The header goes where the code goes.** When ported declarations move to another file, or files are merged, the notices move with them. They are removed only with the last of the ported code.
- This does not apply to code moved between the projects of the organization, except that a header already there is kept.

### Linters

The libraries build with Mathlib's standard linter set and with `autoImplicit` off, and a warning is an error.

- **Fix a warning, never suppress it.** Do not write a comment that excuses it either: rewrite until the linter is satisfied.
- What the set enforces is not repeated as a rule here: the 100-character line, `·` as the focus dot, `<|` rather than `$`, `fun x ↦ …`, spaces around operators, no numeric projections (`h.1`), `show` only where it does not change the goal.
- Follow Mathlib's deprecations when they appear, instead of keeping the old name alive.

### Size and division

- **Do not split one result over many files.** Files cut up for the convenience of working on them are merged before the pull request. Two files are justified when somebody would import one without the other.
- **A `Basic.lean` holds the definitions of its subject and the facts proved about them**, because every other module of the subject imports it. An `axiom` or an `open_problem` never goes there: it would reach every module downstream. It goes in a module of its own, or in that of the results it is about.
- When a second file with the same leading name appears, `Foo.lean` beside `FooBar.lean`, and `Foo` names their common subject, make a directory: `Foo/Basic.lean` and `Foo/Bar.lean`.

## Placement

### Follow Foundation's directory structure

**As a rule, the directories of a project are those of [Foundation](https://github.com/FormalizedFormalLogic/Foundation).** A module sits at the path Foundation has, or would give it, with the library's name in place of `Foundation`: what belongs next to `Foundation/Foo/Bar.lean` goes under `<Library>/Foo/`. Someone who knows one project then finds their way in all of them, and a module can move to Foundation without a rewrite.

- **Look at Foundation's tree before creating a file or a directory**, at the revision the project depends on, and use its names with its spelling and nesting. Only a person's name in the name of a new file is written [with its diacritics](#declarations-1) even if Foundation transcribes it.
- **Find the directory by the topic** (the theory, the calculus, the semantics), never by the kind of result or by the paper it comes from.
- **Never invent a top-level directory for a theme.** One that Foundation has no directory for gets a subdirectory of the closest one.
- **When Foundation reorganizes, follow it**, in a `refactor` pull request of its own.
- **Exceptions** are the modules that exist because the project is not Foundation, such as its Mathlib supplement and the place reserved for what is destined for Foundation. Any other departure is explained in the pull request.

### Generic and specific material

- **Generic material goes to its own module.** A definition or lemma is generic if its statement mentions none of the notions its module is about, and something outside the construction at hand could plausibly use it. It does not belong next to the theorem that first needed it, where nobody will find it and the next file will prove it again.
- **Generic material is sorted by where it is headed.** Of what is generic, the part that mentions no notion of Foundation goes to the project's Mathlib supplement (`ToMathlib/` or `Vorspiel/`). Mentioning none is not enough by itself: the supplement is for reuse. What is destined for Foundation goes to the place the project reserves for it. A module that straddles the two is split.
- **The reverse is wrong as well.** What serves one construction only does not go in a generic module just because its types are generic: neither a lemma whose hypotheses only make sense for one theorem, nor an auxiliary type or order made for one construction, with its instances and lemmas. It stays in the file of that construction. For example, an order on `ℕ × Bool` devised for a single counterexample stays next to the counterexample, while the lexicographic order on a product is generic. To check, name a use elsewhere that is not contrived.
- **Definitions of related axioms or schemes are kept together**, so that they can be compared. Proofs that they are equivalent go in a file of their own.

## Reuse

**Search before you define or state anything**: Mathlib, Foundation, the sibling projects the repository depends on, and the repository itself.

- Search by content and not only by name. The same fact may exist under another name, in a more general form, with the sides of an equation exchanged, or in its dual form.
- Search for the parts as well. A definition assembled by hand often has a library combinator that does the assembly, and a step of routine plumbing usually has a named lemma.
- A definition that duplicates an upstream one under a new name is a review finding. So is a one-line wrapper around an upstream lemma.
- A specialization is not a duplicate when it has real users that would otherwise repeat the same instantiation.
- If the upstream API is missing or awkward, say so in the issue rather than working around it. Never patch sources under `.lake/`.

## Statements

### `theorem` and `lemma`

`theorem` is for main results: what a reader comes to the file for. Every auxiliary statement is a `lemma`, however hard its proof was.

### `∀`, not `¬∃`

That no object has a property is stated with `∀`, or with the positive conclusion it yields. It then applies directly to an object, where the other form needs `push_neg` first.

```lean
-- Avoid:
lemma not_exists_lt_zero : ¬∃ n : ℕ, n < 0

-- Prefer:
lemma not_lt_zero (n : ℕ) : ¬n < 0
```

### The strongest natural form

Machine-written statements keep whatever hypotheses the first proof happened to use. For each hypothesis and each instance argument, ask what fails without it.

- **Drop a hypothesis the statement holds without**, even if the current proof uses it. That the proof uses it, or that a neighbouring lemma has it, is no reason to keep it.
- **Look at degenerate cases first**: empty, zero, a single element. They are often trivially true, so the hypothesis that excludes them can go.
- **Derive a hypothesis that follows from the others** inside the proof.
- **Assume the weakest class** that suffices, at a level Mathlib uses.
- **Generalize where it costs nothing**: a parameter type or an arity instead of a fixed one.

```lean
-- Avoid: true for the empty list as well.
lemma sum_nonneg {l : List ℤ} (hl : l ≠ []) (h : ∀ x ∈ l, 0 ≤ x) : 0 ≤ l.sum

-- Prefer:
lemma sum_nonneg {l : List ℤ} (h : ∀ x ∈ l, 0 ≤ x) : 0 ≤ l.sum
```

Do not generalize on speculation. A parameter that nothing will ever instantiate differently makes every use longer for no gain.

### Both directions, and equality

**State `↔` or `=` where the converse holds**, not one implication, one inequality or one inclusion. A rewriting lemma serves every use, while a half has to be completed by whoever needs the rest.

```lean
-- Avoid:
lemma image_union_subset (f : α → β) (s t : Set α) : f '' (s ∪ t) ⊆ f '' s ∪ f '' t

-- Prefer:
lemma image_union (f : α → β) (s t : Set α) : f '' (s ∪ t) = f '' s ∪ f '' t
```

- **Check that the converse is true before asking for it.** With `∩` for `∪` only the inclusion holds.
- A condition in the hypotheses can often move into the other side of the equation: instead of assuming `m ≤ n` for `(l.take n).take m = l.take m`, state it with `l.take (min m n)` on the right and no hypothesis.

### Outside the intended domain

**Decide what a function or predicate gives on meaningless arguments, and say it in a lemma.** Choose the value that keeps later statements free of side conditions: zero, the empty set, `False`. Users then have a fact to appeal to instead of the body of the definition.

Such a lemma stands alone. Do not join it by `∧` to the theorem about the intended case.

```lean
lemma sub_eq_zero_of_lt {a b : ℕ} (h : a < b) : a - b = 0
```

### Functions, not single-valued relations

Take `f : α → β` rather than `R : α → β → Prop` with `h : ∀ x, ∃! y, R x y`. The pair makes every user carry a proof of uniqueness and choose the value again. Give a relational version in addition only if something needs it.

### Level of abstraction

**State a fact once, at the level where it belongs.** If a definition or proof uses only the interface of a class, state it for the class, not for the one instance at hand. This is not a licence to generalize on speculation: the more general version must cost nothing in the proof.

### Dual statements

**Two statements that depend on each other's induction are two lemmas in a `mutual` block**, not one conjunction. Each keeps its own name and form, and the proof is not spent on assembling and splitting pairs.

```lean
mutual

lemma isEven_iff : ∀ n, isEven n ↔ n % 2 = 0
  | 0 => by simp [isEven]
  | n + 1 => by grind [isEven, isOdd_iff n]

lemma isOdd_iff : ∀ n, isOdd n ↔ n % 2 = 1
  | 0 => by simp [isOdd]
  | n + 1 => by grind [isOdd, isEven_iff n]

end
```

Use a conjunction where Lean cannot see that the mutual recursion terminates, and derive the two lemmas from it.

### Explicit and implicit arguments

**A hypothesis is explicit, and what can be read off from it is implicit.** An implicit hypothesis cannot be found by unification and has to be passed by name, and an explicit object that a hypothesis determines is written twice.

```lean
-- Avoid:
lemma sub_eq_zero_of_lt (a b : ℕ) {h : a < b} : a - b = 0

-- Prefer:
lemma sub_eq_zero_of_lt {a b : ℕ} (h : a < b) : a - b = 0
```

An object that no explicit hypothesis determines is explicit, except in an `Iff` or an equation used for rewriting.

### Constructions, not existence

When a witness can be written down, define it and state its property. An existence statement hides the witness, and every user has to open it again with `obtain`.

```lean
-- Avoid:
lemma exists_bound (l : List ℕ) : ∃ b, ∀ n ∈ l, n ≤ b

-- Prefer:
def bound (l : List ℕ) : ℕ := l.foldr max 0

lemma le_bound {l : List ℕ} {n : ℕ} (h : n ∈ l) : n ≤ bound l
```

An existence statement that cannot be avoided but is used over and over is turned once into a function, noncomputable if need be. One that is used once stays as it is.

### Statements with content

- **No lemma that restates what is at hand.** Do not state what is a field of a structure, what follows by unfolding a definition with `simp`, or an existence whose witness is the obvious one. State the property that carries content.
- **No vacuous statement.** Check that the hypotheses can be satisfied together, and that the conclusion is not true by definition.
- **The difficulty stays in the proof.** A hypothesis that assumes the hard part, or a structure whose field is the claim, turns a theorem into a restatement of its assumptions. If something needed does not exist yet, it is done first, as its own work.
- A simple correct lemma is not vacuous. This is not an argument against small lemmas that are used.

### Universes

**State universes as generally as possible**, including one that occurs only in a hypothesis. A bare `Type` restricts the result to the lowest universe without saying so: a caller who has the hypothesis for types in another universe cannot use the lemma, while the general form contains the concrete one as `foo.{0}`.

```lean
-- Avoid:
lemma of_forall_card {p : ℕ → Prop} (H : ∀ (α : Type) [Fintype α], p (Fintype.card α)) (n : ℕ) : p n

-- Prefer:
lemma of_forall_card {p : ℕ → Prop} (H : ∀ (α : Type*) [Fintype α], p (Fintype.card α)) (n : ℕ) : p n
```

- Quantify with `Type*`. Declare `universe u` and write `Type u` where the universe has to be named.
- **Where the universe cannot be inferred, give it at the use site**, `foo.{0}`, instead of fixing it in the statement. Elaboration then fails with "contains universe level metavariables", typically because the universe occurs only in a hypothesis.
- **Keep the universes of a statement independent of each other** where possible, rather than tying them with `max` or sharing one variable. If the proof needs a type in another universe, move it there: `Shrink` takes a finite or countable type to any universe, while `ULift` only moves a type up.
- **A concrete `Type` is right** for an object that lives there, such as a structure on `ℕ` or `Fin n`, and inside a proof that only has to pick one universe.
- To check, search the diff for a bare `Type` in the statements.

## Definitions

### When to define

**No definition without a second use.** Each definition is one more name to learn and one more layer to unfold. Do not add:

- a function defined for one use: write it inline;
- an auxiliary definition for a transitory representation: use the existing lemmas that bridge the two sides;
- a structure or a class with a single instance in practice;
- an `abbrev` that only re-spells a type.

A definition with one use is justified when it names a notion a reader will look for, such as the subject of a main theorem.

### A definition says what it should

- **A new predicate comes with a use.** A `Prop`-valued definition, class or hypothesis structure needs a theorem that consumes it or a witness that is not degenerate, in the same pull request or already present. Without one, nobody can tell whether it is satisfiable, or whether it means what its name says.
- **A definition comes with the lemmas that characterize it**: how to introduce it, how to use it, how it interacts with the operations in scope. Test this by using it without unfolding. Wherever you have to unfold, a lemma is missing.
- **A characterization does not mention the internals.** A recursively defined function needs its equations stated with the function itself, not only through the approximations or auxiliary predicates of its construction. State the lemma about the internals as well if the proofs use it.
- **A new notion is connected to its neighbours.** When a similar notion exists, state how the two are related: equivalent, stronger, or equal under a condition. Otherwise results about one never reach the other.
- **A definition that departs from the standard one says so**, and comes with the equivalence and the assumptions it needs. If the equivalence is not proved, say that too.
- **No free data in a structure.** If the laws leave a field unconstrained on some inputs, two terms that agree on everything meaningful can still differ, and no extensionality lemma holds. Carry only what the laws use.

```lean
-- Avoid: the values of `vertex` beyond `length` mean nothing, but tell two paths apart.
structure Path (α : Type*) where
  length : ℕ
  vertex : ℕ → α

-- Prefer:
structure Path (α : Type*) where
  length : ℕ
  vertex : Fin (length + 1) → α
```

- **Carry a property in the type of the data**, not as a second field beside it, when a type for it exists. The property then travels with the value.

```lean
-- Avoid:
structure Grid where
  width : ℕ
  width_pos : 0 < width

-- Prefer:
structure Grid where
  width : ℕ+
```

- **No parameter the fields do not use.** It tells apart objects that are the same.
- **No choice and no decidability in a structure.** Take `Nonempty`, not `Inhabited`: a default element makes two structures differ that agree on everything else. Assume `DecidableEq` in the declarations that compute with it.
- **Do not bundle lemmas into a `structure … : Prop` for convenience.** It is justified when three or more properties must travel together as the hypothesis of a mutual or nested induction. Otherwise state separate lemmas.

### How to define

- **Recurse in the direction that needs no helper.** If the recursion needs an auxiliary function to know where it is, try passing the changed argument to the recursive call instead.

  ```lean
  -- Avoid: the last element depends on the parity of `n`, which needs a function of its own.
  def alternating (b : Bool) : ℕ → List Bool
    | 0 => []
    | n + 1 => alternating b n ++ [flipTimes n b]

  -- Prefer:
  def alternating : Bool → ℕ → List Bool
    | _, 0 => []
    | b, n + 1 => b :: alternating (!b) n
  ```

- **Use the recursion principles and constructions the repository has packaged**, rather than transcribing the construction of the source. A paper builds by hand what a library provides once, and the hand-built version has to prove all of it again.
- **Operations that already have a class are instances of it.** A new kind of object with a sum or an order gets `Add` or `LE`, not a symbol of its own, and the general lemmas come with the class.

### Notation

- **Existing notation over new notation.** Use the classes Mathlib and Foundation provide (`Insert`, `HAdd`, …) instead of a symbol of your own, and use the notation already introduced for an object everywhere, in code and docstrings alike.
- New notation is for an object that occurs often and whose written form is hard to read. It is `scoped`, and takes its precedence from the notation Mathlib has for a similar object.
- **`scoped` does not prevent a clash** with notation that is open at the same time. Search for the symbol first, quotation marks and brackets in particular. If it is taken, choose another or make yours `local`.

### Visibility

- **`private` is for a step specific to the surrounding argument.** A result that would stand on its own elsewhere is moved to where it belongs and made public. Hiding it there does not correct its place.
- A Mathlib supplement holds no `private` declarations: the next file that needs one must be able to reach it.

## Unproved statements

### No `sorry`

**Never write `sorry`**, not even temporarily in a commit. Nor is any of these a substitute:

- `native_decide`, which trusts the compiler;
- a statement weakened until it becomes provable;
- a hypothesis that assumes the missing part.

An unproved statement is reported as unproved.

### Axioms stand for known theorems

A known theorem awaiting its proof is an `axiom` under the name the theorem will keep, and is listed in `forgive.yml` under that name. The audit then says which unproved results a declaration leans on, where every `sorry` would collapse into one anonymous `sorryAx`.

- Before adding one, make sure the statement is true as written. A false axiom proves everything.
- A gap inside a proof becomes a named axiom for the fact it stands for.
- Proving it turns the `axiom` into a `theorem` and deletes its entry.

**An `axiom` can silently drop a hypothesis.** Lean adds an instance bound by `variable` to a `theorem`, but to an `axiom` only if the statement itself mentions it. The result is *stronger* than intended, possibly false, and neither the build nor the audit notices:

```lean
variable {α : Type*} [Preorder α] [NoMaxOrder α]

axiom exists_gt (a : α) : ∃ b, a < b

#check @exists_gt
-- ∀ {α : Type u_1} [inst : Preorder α] (a : α), ∃ b, a < b
-- `NoMaxOrder α` is gone, and the axiom is false.
```

Run `#check @name` on every `axiom` you add and compare the printed type with what you meant. Write the missing instance into the statement itself: `axiom exists_gt [NoMaxOrder α] (a : α) : …`.

### Open problems

An open problem is stated with `open_problem`, never as an `axiom`: a statement of unknown truth may be false. `open_problem Name := p`, from [OpenProblem](https://github.com/FormalizedFormalLogic/open-problem), declares `def Name : Prop := p` and records it for the published list.

- `Name` is the name the theorem would carry, so that proving it keeps the name.
- The docstring is mandatory. It asks `p` as a question and cites the source. It does not say that the problem is open, which the command already says.
- It is not listed in `forgive.yml`.
- A result that depends on it takes it as a hypothesis, `(h : Name)`.

## Declarations

### Shared binders

**Declare variables with `variable`**, not ad hoc in each statement. This covers types and instances, and also elements, and a hypothesis that a whole block takes.

```lean
section

variable {f : ℕ → ℕ} (hf : ∀ n, f n ≤ n)

include hf

lemma apply_zero : f 0 = 0 := …

lemma apply_apply_le (n : ℕ) : f (f n) ≤ n := …

end
```

- Cut a new `section` when the context changes, instead of keeping one block for the whole file.
- Do not scatter small sections that each declare the same variables again. Merge neighbours with the same binders.
- List only what the section uses. The linter does not report a letter in a `variable` line that no statement mentions.
- A binder that only one declaration uses stays in that declaration.

### Headers

**A header takes as few lines as fit.** Up to 100 characters it is one line. A longer one is broken as late as possible, each line filled, with continuation lines indented four spaces. A type is not moved to a second line when it fits on the first.

### Attributes

An attribute goes on the line above the declaration, together with any others, so that it does not lengthen the header. The same holds for `@[inherit_doc]` above a `notation`. Only `@[expose] public section` stays on one line.

```lean
variable {α : Type*} [Preorder α] {a b c : α}

lemma foo_trans (hab : a ≤ b) (hbc : b ≤ c) : a ≤ c := hab.trans hbc

@[simp]
lemma foo_refl : a ≤ a := le_rfl
```

- **`@[simp]`** is for normal forms: the right-hand side is simpler than the left, and the lemma cannot loop.
- **`@[grind]`** is for lemmas that plausibly help close goals, with a direction (`@[grind =>]`, `@[grind .]`) where it matters.
- Do not attach them mechanically. Each one costs time in every later call.

### Instances

- **Make an instance only of what inference can find.** Every argument must be determined by the type of the instance or be an instance itself. Anything with a further hypothesis is a `lemma` or a `def`, named for what it gives.
- **A property of a compound term is not an instance argument.** Inference gives up on an arbitrary expression. Take an ordinary hypothesis, with a default proof where a tactic settles it.
- **`outParam` for a class argument that the others determine**, so that inference does not wait for it.
- **Do not `extends` the same data twice.** When several classes are to be combined, the structure they share is an argument, `class Foo (α : Type*) [Base α]`. Extending it in each gives the combination several copies that need not agree.

### Default proofs

`(h : p := by tac)` spares the user a routine proof. It belongs on **definitions**, where the term is written out by hand.

It does not belong on lemmas. There the proof is a parameter that unification fills in from the goal, and a default would build another one. Inside lemmas about the definition, pass the hypothesis explicitly, so that a mistake is an error and not a silently different proof.

```lean
def pred (n : ℕ) (h : 0 < n := by omega) : Fin n := ⟨n - 1, by omega⟩

lemma val_pred {n : ℕ} (h : 0 < n) : (pred n (h := h)).val = n - 1 := rfl
```

### Lemmas used in one direction

- When call sites keep reaching for `.mp` or `.mpr` of an `Iff`, name the directions with `alias ⟨foo_of_bar, bar_of_foo⟩ := foo_iff_bar`. The name is what a later reader searches for. An `Iff` used in one direction once needs no alias.
- Do not refer to a `List.TFAE` by index (`foo_tfae.out 1 0`) from other proofs: the indices break when the list is reordered. Cut the implications out as named lemmas.

## Naming

### Declarations

- **A name describes the conclusion**, not the proof and not the place where it is used.
- **A theorem is not named after a person**, as a rule. A person's name does not say what the theorem states, and one person has several theorems. The theorem gets a name that describes its conclusion, and the customary name, which many will search for, is an `alias` right after it, with a one-line docstring that says whose theorem it is.

  ```lean
  -- Avoid:
  theorem euclid (n : ℕ) : ∃ p, n ≤ p ∧ Nat.Prime p := …

  -- Prefer:
  theorem exists_infinite_primes (n : ℕ) : ∃ p, n ≤ p ∧ Nat.Prime p := …

  /-- Euclid's theorem. -/
  alias euclid := exists_infinite_primes
  ```

  - A file is named for its content as well, not after a person.
  - The rule is about theorems. An object whose established name contains a person's, such as a Cauchy sequence, keeps it: it is the name of the notion in the literature.
  - Existing theorems are not renamed in passing: that is a `refactor` of its own.
  - Titles of issues and pull requests may use the customary name.
- **A person's name is written with its diacritics**, not in an ASCII transcription: `MöbiusFunction`, not `MoebiusFunction` or `MobiusFunction`. That is how the name is spelled, and with a single spelling one search finds every use. This holds for the names of declarations and files, for docstrings and comments, and for the text of issues and pull requests, also where older neighbours use a transcription. Lean accepts letters such as `ö` and `Ł` in identifiers without `«»`. To check, look at every person's name in the diff: no build or linter reports a transcription.
  - The exception is a spelling that is not ours to choose: declarations of Mathlib and other dependencies, such as `ArithmeticFunction.moebius`, URLs, and keys of `references.yml`.
  - Existing names are not changed in passing: that is a `refactor` of its own.
- **A name claims no more than the statement**: no `_iff` for one direction, no `_eq` for an inequality, no `unique` without uniqueness.
- **Look at neighbouring declarations first.** Agreement with them is worth more than a name that is better in isolation.
- **Full names, not private abbreviations**: `LeastUpperBound`, not `LUB`, and likewise in the lemmas derived from it. Abbreviations the repository already uses are fine.
- **A name does not repeat its namespace**: `Foo.Bar`, not `Foo.FooBar`.
- **Nor does it lean on the namespace for its meaning.** After `open Foo`, a bare `theory`, `scheme` or `language` says nothing.
- **Take the name of a notion from the literature**, not from a description of its encoding. Where the repository already has a name for it, use that one, and record the source's spelling in the docstring of the definition if it helps.
- **Predicates are adjectival**: `Bounded`, `Provable`.
- **Related notions have related names.** If one of a pair is `FooWith` because it takes a parameter, the other is `Foo`, and a third notion does not take a name that suggests it belongs to the pair.
- **No name that collides with core or Mathlib when the namespace is open**: not `Pure` or `True`, but `IsPure` or a more specific word. The prefix `Is` is justified by this.
- **The version used most gets the short name**, and the variant the longer one: `foo` for the function, `fooRel` for the relational version.
- **Parameters come before the object they apply to**, in the order the neighbouring definitions use.

### Variables

- **One symbol, one kind.** The same notion gets the same letter throughout, and a letter is not reused for an object of another kind in the same file.
- Lowercase for elements, `f g h` for functions, `P Q` for predicates, `R S` for relations. The arity does not change the letter.
- `h…` is for hypotheses, never for elements.
- A longer name that says what the object is may stay, and so may customary mathematical notation.

### Steps of a proof

**Name intermediate steps `h₁`, `h₂`, …**, or conventionally (`hp`, `ih`), and let the type carry the meaning. A descriptive name duplicates the type and goes stale when the statement changes. It is warranted when the fact is referred to several times, far from where it was proved.

```lean
-- Avoid:
have ha_le_b_of_lt : a ≤ b := hab.le
have hb_le_c_weaken : b ≤ c := hbc.le
exact ha_le_b_of_lt.trans hb_le_c_weaken

-- Prefer:
have h₁ : a ≤ b := hab.le
have h₂ : b ≤ c := hbc.le
exact h₁.trans h₂
```

## Namespaces and `open`

- **Open a namespace instead of repeating its prefix**, and once it is open do not write the prefix anyway. An `open` ends with the enclosing `section` or `namespace`, so a file may need it again.
- Nest declarations under one `namespace` rather than spelling the prefix in each name.
- A declaration whose first explicit argument has a type `Foo` belongs in the namespace `Foo`, so that `x.bar` works.
- When a wholesale `open` makes a name ambiguous, open selectively, `open Foo (bar)`, instead of giving up on it.
- `scoped` notation from another file needs `open scoped Foo`.

## Terms

- **Omit type annotations that are inferred**, in statements as well as in proofs. They lengthen the expression and tell the reader nothing new. This includes a type ascription `(t : T)` whose type is determined by another argument of the same expression. To check, remove the ascription and build. Keep it where elaboration fails or picks another type without it, as in `(2 : ℤ) - 3 < 0`, where the numerals would otherwise be natural numbers and the statement would still elaborate.

  ```lean
  variable {α : Type*} {s : Set α}

  -- Avoid:
  lemma subset_empty_iff' : s ⊆ (∅ : Set α) ↔ s = (∅ : Set α)

  -- Prefer:
  lemma subset_empty_iff' : s ⊆ ∅ ↔ s = ∅
  ```

- **`<|` over trailing parentheses**, whenever the argument runs to the end of the term: `exact Or.inr <| Or.inl h`, not `exact Or.inr (Or.inl h)`.
- **Field notation where possible**: `t.f` rather than `Foo.f t`.
- **Symbolic shorthand where it exists**: `⟦x⟧` rather than `Quotient.mk s x`.
- **No eta-expanded lambdas**: `f '' s`, not `(fun x ↦ f x) '' s`. A lambda stays when it changes the type of its argument, as when it inserts a coercion.

## Proofs

Construct terms directly when the type determines them, and hand the residue to automation, rather than opening holes and filling them one by one.

### `refine`, `use` and anonymous constructors

**Avoid `refine … ?_`.** Choose by what is already in hand.

- **Everything is in hand**: build the term.

  ```lean
  -- Avoid:
  refine ⟨n, ?_, ?_⟩
  · exact hn
  · exact hn.le

  -- Prefer:
  exact ⟨n, hn, hn.le⟩
  ```

- **The witness is new and tactic work remains**: give the witness to `use`, split with `and_intros`, and discharge each goal under its own dot. `use` takes data only, never a proof.

  ```lean
  -- Avoid:
  refine ⟨2 * n + 2, ?_, ?_⟩

  -- Prefer:
  use 2 * n + 2
  and_intros
  · omega
  · simp [parity_simps]
  ```

- **Several components are in hand and the last needs work**: this is where one `?_` is right. Unrolling it into `use`, `constructor`, `· exact h` spends a line on each thing the reader already has.

  ```lean
  obtain ⟨n, hn, hpos, hp⟩ := h

  -- Avoid:
  use n
  constructor
  · exact hn
  · constructor
    · exact hpos
    · …

  -- Prefer:
  refine ⟨n, hn, hpos, ?_⟩
  …
  ```

- **`apply f`, not `refine f ?_`.**
- **No `refine fun h ↦ ?_`.** Binders are introduced with `intro`, whether the lambda is the whole term or a component of it (`refine ⟨h, fun x hx ↦ ?_⟩`, `refine foo fun x ↦ ?_`). Keep one only where every alternative is clearly worse.

  ```lean
  -- Avoid:
  refine fun n hn ↦ ?_
  refine ⟨h, fun n hn ↦ ?_⟩

  -- Prefer:
  intro n hn

  and_intros
  · exact h
  · intro n hn
    …
  ```

- **No long tactic blocks inside an anonymous constructor.** `⟨x, by simp, hx⟩` is fine. With real proofs in the components, use `constructor` or `and_intros`, so that each part starts on its own line.

### Introducing and taking apart

- **`intro`, not a lambda around a tactic block.** A proof reads as a sequence of tactics, and a lambda in front of `by` hides the first one.

  ```lean
  -- Avoid:
  have h : ∀ n, f n ≤ n + 1 := fun n ↦ by simpa using hf n

  -- Prefer:
  have h : ∀ n, f n ≤ n + 1 := by
    intro n
    simpa using hf n
  ```

  A lambda whose body is a term stays. So does one that gives a structure field whose type begins with an implicit binder, where `intro` would name the implicit argument.
- **`obtain` for witnesses.** For other patterns `rcases` and `rintro` are equally fine.
- **`replace`, not `have`, to redo a hypothesis under its own name**: `replace hn := hn.left`. With `have`, the old one stays in the context as `hn✝`, where automation still sees it.
- **`by_contra! h`**, not `by_contra h` followed by `push_neg at h`.
- **No chains of `Or.inl`, `Or.inr`, `left`, `right`.** They make the reader count. With two disjuncts use `left` or `right`. In a longer disjunction select with Foundation's `disj n`, which counts from 1. If it is routine, close the goal with `tauto`, `simp` or `grind`.

  ```lean
  -- Avoid, for `p ∨ q ∨ r`:
  exact Or.inr <| Or.inr h

  -- Prefer:
  disj 3
  exact h
  ```

### Rewriting

**`simp` closes goals. It is not a general rewriting tool.** After a non-terminal `simp` the reader cannot see the goal, and the proof breaks when the simp set changes.

- A `simp only [L]`, `simp [L]` or `simp at h` that applies one `Iff` or one equation is written with that lemma: `apply L.mpr`, `L.mp h`, `rw [L]`.

  ```lean
  -- Avoid:
  simp only [Nat.lt_succ_iff]
  exact h

  -- Prefer:
  apply Nat.lt_succ_iff.mpr
  exact h
  ```

- State an intermediate goal with `have` or `suffices`, so that it is written down.
- A short `rw` is fine. A long, order-sensitive chain of `rw` breaks on the first rename upstream: replace it with one terminal `simp`, or with `calc`.
- The exception is where avoiding a non-terminal `simp` makes the proof markedly longer or artificial.

**`change` marks a definitional step**, and is used only when the goal really unfolds. Restating the goal as it is already displayed is noise. If the step rests on an accident of an encoding, state a lemma and rewrite with it instead: the accident may not survive the next change of the definition.

### Automation

- **Finish with automation.** State the few needed facts as `have`s and close with `grind`, `simp`, `simp_all`, `omega`, `tauto` or `ring`. Do not chain compositions by hand (`h₁.trans <| h₂.trans <| …`), and do not split routine cases with `rcases` only to close each with `exact ⟨…⟩`.
- Try `grind` before settling on a longer sequence, and on the trivial cases of an induction before writing them out.
- **Short is not the same as robust.** A `simpa` that closes a surprising goal by unfolding half the context tells the reader nothing and will break. State the fact it found.

### `calc` and induction

- **`calc` for chains.** A run of `have`s that walks a term to its final form hides the chain it computes.

  ```lean
  calc
    a = b := h₁
    _ ≤ c := h₂
    _ < d := h₃
  ```

- **Pattern matching for structural induction**, or `induction` with a batch discharge.

  ```lean
  lemma length_append : ∀ l₁ l₂ : List α, (l₁ ++ l₂).length = l₁.length + l₂.length
    | [], _ => by simp
    | _ :: l₁, l₂ => by simp [length_append l₁ l₂, Nat.add_right_comm]
  ```

### Length

- **Keep proofs short.** A block beyond about thirty lines wants structure: named facts whose statements read as a sequence of steps.
- **Fold a lemma used once into its use**, and do not split off working lemmas nobody will reuse. The reader otherwise has to jump away and back, and the file fills with statements that mean nothing on their own.
- **Factor out what is repeated.** Two copies of a substantial argument are one lemma. A one-liner or a short routine step is not worth it.
- If a proof stays beyond about fifty lines after shortening, cut it at a natural stage into a `private` lemma. If there is no such stage, say in a comment what the parts are.
- Move long proof obligations out of the body of a `def` or an `instance`.

### Options and axioms

- **Never raise `maxHeartbeats`.** Needing it means the proof is in an inefficient form: extract lemmas, narrow the `simp` or `grind` set, avoid heavy unfolding.
- **Any other `set_option` carries a comment** saying which option is changed, why, and for what, so that a later reader sees it is deliberate.
- **Constructive where possible.** Prefer proofs that do not need `classical`, unless avoiding it makes the proof much longer.

### Layout

**No `;`.** One tactic per line, with nothing at the end of it, and no `tac₁; tac₂` on one line. Remove every `;` from the code you touch. (`<;>` is a different thing and is fine.)

```lean
-- Avoid:
intro n;
have h₁ := hf n; omega;

-- Prefer:
intro n
have h₁ := hf n
omega
```

## Comments and docstrings

Everything under version control is in English.

### Docstrings

- **A docstring states what its declaration says**, never how or why the proof works.
- **It promises no more than the statement delivers.** Check it against the hypotheses. A docstring copied from a neighbour, or left behind by an older version of the statement, is worse than none.
- **Not every declaration gets one.** Omit it when it repeats the declaration in English. What earns a docstring is an important theorem or lemma, and a definition whose intent the statement does not convey.

```lean
-- Avoid: it repeats the statement.
/-- `a ≤ a` holds for every `a`. -/

-- Avoid: it describes the proof.
/-- By induction on `l`, using `le_max_left` in the step. -/
```

- **A module docstring is a title, at most a sentence or two** on what the file is about, and the sources the file draws on. It does not list the declarations, and does not grow when one is added.
- **Mathematics in docstrings is written in Lean, not TeX**: the definitions and notations the code uses, in backticks. `` `2 ≤ n` ``, not `$n \ge 2$`. Look the notation up rather than guessing it, starting from the type of the declaration itself. Where Lean has no counterpart, write plain Unicode or words. Text rendered by GitHub is different: see [contributing.md](./contributing.md#text-on-github).

### Comments

- **Inline comments only for what the code cannot say**, in about one line: an elaboration pitfall, or why the natural alternative fails. Do not restate a `have`, and do not write "Implementation notes". A design that needs that much explanation needs restructuring.
- **No commented-out code.** Git remembers it.
- **No development artifacts**: plan steps, issue or pull request numbers, "TODO after review", section labels of a draft, the status of another file. They mean nothing to a later reader, and nobody updates them.

### Citations

Cite sparingly: in the module docstring, and on the important theorems and lemmas. Other declarations need no citation, and a source is not repeated along the way to a result.

Citations end the docstring, one line per key. Write the key alone, without theorem, section or page numbers: `[Abc00]`, not `[Abc00, Theorem 1.2]`. Add a location only where a reader could not find the result otherwise.

```
- [Abc00]
- [Xyz99]
```

- The key must have an entry in `references.yml` (Hayagriva, sorted by key), added in the same pull request.
- **Open the source and check that it contains the statement.** A plausible key on the wrong result is worse than no citation.
- Cite the source the declaration actually follows, not the nearest one. If it combines two, cite both.
- No citations in running text, and no author names, years or titles spelled out. The customary name of a theorem is not a citation: the docstring of its [alias](#declarations-1) may name the person.
- Where there is no source, cite nothing. Never write prose to say that a result is routine or has no source.
