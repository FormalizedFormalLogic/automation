# Modal and propositional logic

What [style.md](../style.md) does not cover, for modal, provability, interpretability and propositional logics.

## Letters

| kind | letters |
| --- | --- |
| propositional variables | `a`, `b`, `c` |
| formulas | `A`, `B`, `C`, `D` |
| lists and finite sets of formulas | `Γ`, `Δ` |
| sets of formulas | `X`, `Y`, `Z` |
| sequents | `S`, `S'`, `S₁` |
| worlds of a Kripke model | `x`, `y`, `z`, then `w`, `v`, `u` |

- **Not `φ`, `ψ`.** These are first-order formulas, which occur alongside modal ones wherever a logic is interpreted in a theory. Not `P`, `Q` either, which are predicates.
- Introduce formulas in order, `A`, `B`, `C`, without skipping letters.
- **A sequent stays `S`**, even next to a logic of that name. The notation of a calculus brackets the logic, so the two never collide.
- **Labelled formulas** take the letter with an `ℓ` prefix, `ℓA`, and finite sets of them `ℓΓ`. The prefix sets them apart from the unlabelled ones, which appear beside them wherever two calculi are related.

## Names

- **Membership in a logic is named `provable_*`**, not `mem_*`. That a logic is represented as a set is a detail of the encoding.
- **A logic is called what the repository calls it**, not by the source's notation. The docstring of its definition may record the other names, so that a reader coming from the literature finds it.

## Models

When one model is built from another, index the new one by `Model.World` of the old one, instead of introducing another type of worlds and a map between them.
