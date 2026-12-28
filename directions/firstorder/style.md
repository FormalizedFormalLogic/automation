# First-order logic

What [style.md](../style.md) does not cover, for first-order syntax, theories and their models. [Arithmetic](../arithmetic/style.md) and [set theory](../settheory/style.md) build on this.

## Letters

| kind | letters |
| --- | --- |
| formulas | `φ`, `ψ`, `χ` |
| sentences | `σ`, `π` |
| truth definitions: formulas considered for the T-schema `σ 🡘 𝕋/[⌜σ⌝]` | `𝕋` |
| sequents, lists of formulas | `Γ`, `Δ` |
| theories | `T`, `U` |
| entailment systems | `𝓢` |
| models | `V`, then `W` |

A truth definition has a letter of its own because `τ` does not tell its role, and looks like another sentence next to `σ`. `𝕋` is for a formula considered as a candidate, also where the result is that none exists. It is not for a formula that numerates or binumerates a set of theorems, nor for the partial truth predicates, which keep their own names, such as `partialTrue`.

The type of a model is called `V` for a technical reason as well: the bracketed model in Foundation's definability notations expands to the named argument `(V := V)`.

## Provability

- **Unprovability is `T ⊬ φ`**, not `¬T ⊢ φ`. The lemmas about unprovability are stated with it.
- **The meta level uses `T ⊢ σ`.** The internalized `Proof` of the bootstrapping is for statements made inside a model. A result about provability that mentions it outside one forces every user through the coding.
- **State provability over the weakest base theory that suffices**, as a statement about that theory. Quantifying over every `T` with an instance saying that it extends the base theory adds nothing: provability transfers to stronger theories by a general lemma.

## Schemes and theories

- **A scheme is a function** that takes a formula and returns a sentence. Its instances can then be named and reasoned about one at a time.
- **Its restriction to a class of formulas is a set of axioms**, typed `Set (Sentence L)`, not `Theory L`. Only what bundles such sets with a base theory is a `Theory L`. The type then tells the reader whether something is meant as a theory in its own right.
- Definitions that return data are in lowerCamelCase, schemes included.

## Syntax

- **A definition about syntax does not mention a model.** A formula built from other formulas takes them as arguments, not a model from which they are chosen. Otherwise the same formula becomes a different one in each model. The exception is a formula with parameters from the model, which cannot be written without it.
- **Syntactic results are constructive.** Work with `Derivation`, which is data, rather than with the proposition that one exists, and define the resulting formula or derivation as a computable function. An existence lemma in terms of `⊢` may accompany it, since that is what most users start from.
- **Occurrences are collected in a `Multiset`**, not a `Finset`: the same symbol at two places occurs twice, and no `DecidableEq` is needed. Convert to a set where only membership matters. Where a computation needs an order, take a `Multiset.Traversal` instead of choosing a list.

## Formulas and the relations they define

- **Tie a formula to its relation by a definability instance.** Do not pair it with a hand-written `eval_` lemma (`V ⊧/![x, y] φ ↔ R x y`): state that the formula defines the relation with Foundation's classes. `simp` finds the instance by itself, and `definability` builds on it, while an `eval_` lemma has to be named at every use.
- In a language without a hierarchy the classes are `L-relation[V] R via φ` and `L-predicate[V] P via φ`.
- **Exception**: a lemma that computes a formula's value only under extra hypotheses cannot be an instance, and stays a lemma.
- **Argument order follows `Semiformula.Eval`**: parameters before the formula.

## Model-theoretic arguments

- **Work with predicates on the model and their definability**, not with formulas and `⊧/`. Do not quantify over formulas inside such an argument.
- **Connect an axiom scheme to its models through one lemma**, stated for definable predicates, and run every induction through it. The formula that represents the predicate then never appears.
- **Keep syntactic operations out** (`Rew.q`, `Rew.subst`, `emb`), both of these proofs and of the statements built on them. If one shows up in a downstream statement, a lemma is missing where syntax and model meet.
- **Reduce a claim about a translated model to the original one** with the `translate_iff` lemma of the translation, instead of unfolding the translated structure. Do not put a second structure instance on its domain.
- The usual route is syntax, then model, then syntax: translate the claim into one about models, argue there, and return by completeness. Such a proof only has to pick one universe, so a concrete `Type` is right in it, `complete _ _ fun (V : Type) _ _ ↦ …`, but not in a statement that quantifies over models: see [style.md](../style.md#universes).
