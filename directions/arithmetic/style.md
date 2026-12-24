# Arithmetic

What [style.md](../style.md) and [firstorder/style.md](../firstorder/style.md) do not cover, for first-order arithmetic and arithmetized metamathematics.

## The arithmetical hierarchy

### Writing a class

The same class is written differently depending on where it stands:

| place | form | not |
| --- | --- | --- |
| the name of a declaration | `sigma1`, `pi2`, `delta0`, as in `provable_of_peano_pi2` | `sigmaOne`, `pi_two`, `deltaZero`, `Π₂` |
| the same, where the name is in UpperCamelCase | `Sigma1`, `Pi2`, `Delta0` | `SigmaOne` |
| code, docstrings and titles | `𝚺ᴬ₁`, `𝚷ᴬ₂` | `𝚷ᴬ_[2]` where the short notation exists |
| the text of issues and pull requests | `$\Sigma_1$` | `Σ₁`, `Sigma_1` |

### Which hierarchy

**The standard hierarchy of the literature is `PrenexHierarchy`.** `Hierarchy` also admits bounded quantifiers and Boolean combinations. Bringing such a formula to prenex form needs collection, so over a weak base theory the two give different theories.

- Formalize a statement about $\Sigma_n$ or $\Pi_n$ from the literature with `PrenexHierarchy`.
- If the source means the broad class, or the proof only works for it, say so in the docstring.
- When a result for one is transferred to the other, check that the base theory proves the collection it needs.

## Definability

**A formula known to lie in a class is typed by the class**, not given a separate `hierarchy_foo` lemma, which every user would have to supply again. It is built with `.mkSigma` and followed by its `Defined` instance and the `Definable` instance derived from it, named `fooDef`, `foo_defined`, `foo_definable`:

```lean
def pow2Def : 𝚺ᴬ₀.Semisentence 1 :=
  .mkSigma “a. 0 < a ∧ ∀ r <⁺ a, 1 < r → r ∣ a → 2 ∣ r”

instance pow2_defined : 𝚺ᴬ₀-Predicate (Pow2 : V → Prop) via pow2Def := .mk fun v ↦ by
  simp [Semiformula.eval_substs, Pow2, pow2Def, le_iff_lt_succ]

instance pow2_definable : 𝚺ᴬ₀-Predicate (Pow2 : V → Prop) := pow2_defined.to_definable
```

- A formula whose quantifiers or parameters keep it out of every class uses the unclassified `ℒₒᵣ-relation[V] R via φ`.
- Use `by definability` instead of assembling the definability of a compound predicate by hand. If it fails, an instance for one of the parts is usually missing.
- **A bounded quantifier with `≤` is written `<⁺`**: `∃ x <⁺ y, …`. Only `<` and its abbreviation `<⁺` count as bounded, so a formula with `x ≤ y` does not get its class.
- Use the existing absoluteness and computability results instead of proving them again for one formula.

## Coding

- **The coding stays opaque.** Do not unfold its constants to their values. Keep the lemmas that compute those values `private`, and mark a constant `irreducible` if `simp` keeps opening it. An argument assumes no more of a coding than that it is $\Sigma_1$- or $\Delta_1$-definable, so that it survives a change of the coding.
- **State `Primrec` rather than `Computable`** when it holds: it is stronger and costs nothing.
- **Do not mix two kinds of `Primrec` lemmas in one proof**: those about `encode` and the connectives of formulas, and those about the operations on Gödel numbers. The second kind depends on the coding.
- **Bridge with the standard lemmas**, such as `Computable.encode_iff`, rather than an auxiliary definition for the coded version of an object.

## Hypotheses on theories

- **Assume of a theory what its users have.** A result about axiomatizable theories assumes that the axioms are r.e., not that they come with a $\Delta_1$ definition, unless the proof needs one.
- **A construction does not raise the metatheory.** If obtaining an auxiliary formula, such as a $\Delta_0$ matrix, needs collection, do not assume collection throughout. Let a class such as `Theory.Presentation` supply the formula, and leave obtaining it to whoever builds the instance.

## Letters

- Elements of a model are lowercase. A capital is for a large quantity built from the lowercase one, as in `B = 2 ^ b`.
- Where standard numbers and elements of a model occur together, they get different letters. A reader who takes one for the other misreads the statement.

## Names of theories

Theories of induction and related schemes start with `I` in declaration names (`IOpen`, `IDelta`). The notation follows the ones Foundation has.
