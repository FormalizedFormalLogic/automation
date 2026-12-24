# Set theory

What [style.md](../style.md) and [firstorder/style.md](../firstorder/style.md) do not cover, for set theory.

## Definability

A formula is tied to the notion it defines with Foundation's classes for `ℒₛₑₜ`, not with a hand-written `eval_` lemma. The formula and its instances live in the namespace of the notion, named `dfn`, `defined` and `definable`:

```lean
instance IsOrdinal.defined : ℒₛₑₜ-predicate[V] IsOrdinal via IsOrdinal.dfn := …

instance IsOrdinal.definable : ℒₛₑₜ-predicate[V] IsOrdinal := IsOrdinal.defined.to_definable
```

- Relations use `ℒₛₑₜ-relation[V] R via φ`, functions `ℒₛₑₜ-function₁[V] f via φ`.
- **Definability results are instances**, not lemmas, so that `definability` finds them.
- **Take a function with its definability**, `(F : V → V) (hF : ℒₛₑₜ-function₁[V] F)`, rather than a relation with a proof that it is single-valued.
- **In a definition that takes a predicate or function, its definability is a hypothesis with a default proof**, `(hP : ℒₛₑₜ-predicate[V] P := by definability)`, not an instance argument, which inference cannot find for a compound `P`. Lemmas take it without the default: see [style.md](../style.md#default-proofs).
- Give a notion these instances when you define it. Separation and replacement for anything built from it depend on them.

## Letters

Models are called `V`, as these notations expect.
