# Organizing an external repository

How to bring the files of a repository written elsewhere, typically by agents and in one go, into the layout of the project that is to take it in: Foundation, AlphaCentauri or a sibling. Below, the **source** is that repository and the **target** is that project.

Such a repository compiles, but its files record how it was made: hundreds of fragments in one directory, names that spell out a path in CamelCase, copies for two toolchains, modules named after a paper or an attempt. The aim is a tree in which someone who knows the target finds everything where they expect it, and from which a topic can be moved over without a rewrite.

This file is about modules, directories and namespaces. Where it conflicts with the conventions of the source, it wins; for the layout, the `AGENTS.md` of the target counts, not that of the source.

## Scope

- **Work in the source**, on a branch of it or of a fork. Nothing is written to the target. How the result lands there is under [After this](#after-this).
- **Move, merge, split, rename and delete; do not improve.** Statements, definitions and proofs stay as they are, apart from names, imports and what a merge, the update to the target's versions or a [linter that was switched off](#linters-that-were-switched-off) requires. Shortening proofs and generalizing statements is a later pass, by [refactor.md](./refactor.md). A diff that does both cannot be checked.
- **Organize what is to be taken in.** If only some results are wanted, take those and what they depend on, and leave the rest of the source alone.
- **Take a large source one main result at a time**, with everything it depends on, starting from the results others build on.
- **Work in parallel where the parts do not depend on each other**, if the user agrees to it: families of modules for the map, upstream searches, destination files that do not import each other. Every agent gets the same brief, with the paths of these files and the directories agreed on, and the parts are checked together at the end. Run only one build at a time in a checkout, and change no file while it is being built.
- **Check the license first.** If there is none, or it is not compatible with that of the target, stop and tell the user. Note which files come from a third party. Every file that is taken in carries [the header for ported code](./style.md#ported-code), unless the source belongs to the organization.

## 1. Start from a build on the target's versions

1. Build the source as it is. If it does not build, stop and report. If it has no `.gitignore`, or one that lets build products through, write one after that of the target, with `.lake` at least, and check with `git ls-files -ci --exclude-standard` that it hides nothing that is tracked.
2. Move it to the toolchain, the dependencies and the `leanOptions` of the target, at the target's current revision, in commits of their own. The imports then name modules that exist there, and a search for duplicates finds what is there now. If this needs more than small repairs, **the directories come first**: do the steps [up to the moves](#3-carry-it-out) on the versions the source has, and update after them, when there are fewer files to repair.
3. If there are several packages, for different toolchains or stages, keep the one closest to the target. The others only contribute what it lacks.
4. **Record what is proved.** List the main results, from the README, the papers and the modules nothing imports, and ask the user if it is unclear what they are. In a scratch file outside git, run `#check @name` and `#print axioms name` on each, and `#print` on the definitions their statements use. Keep the output for the [comparison at the end](#4-check).

`sorry`, `native_decide` and axioms beyond `propext`, `Classical.choice` and `Quot.sound` are reported at this point. Do not repair them here.

## 2. Draw the map

**Decide where everything goes before moving anything.** The map is a table with one line for each module of the source: the path it goes to, the module it is merged into, or the reason it is dropped. Make it from

- the imports: `lake exe graph` draws them, and a short script tells which modules each main result needs and which modules only one other imports;
- the contents: open each file and look at its statements. **Its name and its docstring are not evidence of what is in it.**

Show the map to the user and wait for their agreement, above all on what is dropped. Correcting a line of the map costs nothing, correcting the tree costs a rebuild. Keep it out of git, in a form a script can read: with more than a few dozen modules, let scripts carry out the moves, the merges and the renaming, so that a step can be done again after a correction.

### What is dropped

- **What no main result needs**, unless it is worth having for itself. List it, so that the user can object.
- **What Mathlib, Foundation or the target already has**: vendored copies, and definitions and lemmas proved again. See [refactor.md](./refactor.md#duplicates). If replacing a copy needs more than small changes to the proofs, because the definitions differ, keep it and report it.
- **Traces of history**: modules that only re-export, restate results under their old names, or translate between an old version and a new one.
- **Checks of the development**: audits, replays, `#print axioms` files, tests of single lemmas, and the scripts for them. The CI of the target does this.
- **Everything that is not the library**: papers, release notes, reports, build scripts.

**Generated code is a question for the user.** Terms and tables written out by a program, thousands of lines nobody can read, are not moved over as a matter of course. Say how large they are, which results rest on them, and whether the generator is there.

### Where a module goes

The tree is Foundation's, by [style.md](./style.md#follow-foundations-directory-structure), with the additions the target's `AGENTS.md` names. Have the trees of both open while drawing the map.

- **Place a module by the notion its statements are about**: the theory, the calculus, the semantics. If the target has a file on that notion, the material is headed for that file or stands beside it. Give it the same path in the source, so that the two can be put together later.
- **None of these is a directory or a part of a file name**: the name of the source, a paper or its numbering, a person, a toolchain, a stage or an attempt (`Modern`, `Legacy`, `Final`, `Round3`), a nickname used only in the source, or a word that says nothing (`Core`, `Aux`, `Utils`, `Misc`).
- **A common prefix is a directory in disguise**, but not every word is a level. Translate the prefix into the path the target has for that notion. A directory with one file in it is not worth having, unless the target has it.
- **Generic material leaves the construction it was made for**, and only generic material does: see [style.md](./style.md#generic-and-specific-material). A file of helpers is divided between the supplement and the files that use them.
- **If a module fits nowhere**, say so in the map with the nearest place. Do not invent a top-level directory.

### What becomes one file

**Two files are justified when somebody would import one without the other.** Files cut up while working fail this test almost everywhere.

- **A module that only one other imports is merged into it**, unless it is a topic of its own.
- **A run of files that together prove one result is one file**, with a heading `/-! ## … -/` for each stage, which names its topic and does not tell how it is proved. So are a definition, the lemmas that characterize it and its instances.
- **Several hundred lines is a normal size.** A file under a hundred lines needs a reason to exist. One beyond about fifteen hundred is cut if it has two topics, and stays whole if it has one.
- **Merge only what can be merged.** If `A` imports `B` and `B` imports `C`, then `A` and `C` cannot become one file without `B`. A cycle that seems to be in the way usually shows that a file has two topics: split it first.

With a source of small files, expect far fewer files afterwards. If the map only distributes the old ones over directories, it is not done.

### Example

A library `FastSort`, with everything in one directory, headed for a target that has a `Data/List/`:

| module | in the map | why |
| --- | --- | --- |
| `QuicksortPartitionStepLeft`, `QuicksortPartitionStepRight`, `QuicksortPartitionInvariant` | merged into `Data/List/Sort/Quicksort.lean` | stages of one proof, used only there |
| `PaperTheorem4` | the same file | the main result, which belongs to its algorithm and not to the paper |
| `ModernPermutation` | `Data/List/Permutation.lean` | `Modern` tells it apart from the next one, which goes |
| `LegacyPermutation` | dropped | an older version of the same definition |
| `ListAux` | split: `ToMathlib/Data/List/Basic.lean` and `Quicksort.lean` | two lemmas on `List.take` are generic, the rest only serves the algorithm |
| `QuicksortCheck` | dropped | tests the development |

## 3. Carry it out

In this order, each step in commits of its own, each of which builds:

1. **Drop** what the map drops, and use the upstream version in its place.
2. **Split** the files with two topics.
3. **Merge.**
4. **Move** with `git mv`, without other changes in the commit, so that git recognizes the files.
5. **Rename** namespaces and declarations.
6. **Give the files the target's [layout](./style.md#layout-of-a-file)**: `module`, `public import`, the module docstring, `@[expose] public section`. A `module` can import only modules, so begin with the files that import nothing from the source. Imports that have become redundant go.
7. **Remove** every `set_option linter.… false`, and [fix what the linters then report](#linters-that-were-switched-off).

Regenerate the root module after each step that changes the set of files: `lake exe mk_all --lib <Library> --module`, without `--module` before step 6. A root written by hand often leaves modules out, and those were not built.

As everywhere, there is [no compatibility layer](./refactor.md#renaming-moving-deleting): no forwarding modules, no aliases for old names.

### Merging files

- **Put each former file in a `section` of its own at first**, in the order of the imports. `open`, `variable`, `set_option`, `local` notation and `attribute [local …]` then end where they used to, and no statement picks up a binder from its new neighbour. Join sections afterwards where the context is the same.
- **`private` names can clash** once they are in one file. If the declarations are the same, one goes. If not, rename one.
- **Instances, `@[simp]` lemmas and notation reach further than before**: a part now sees those of every part above it. If a proof breaks or slows down, change the order of the parts before changing the proof.
- **One module docstring remains**, rewritten for the whole file by [style.md](./style.md#docstrings). Those of the fragments mostly tell how the work went, and go.

### Linters that were switched off

**No `set_option linter.… false` is taken over**, whether for a file or for one declaration: `linter.unusedSectionVars`, `linter.unusedSimpArgs`, `linter.unusedVariables`, `linter.style.…` and the like. The target builds with warnings as errors and [never suppresses one](./style.md#linters), so this is not left to the later pass.

- **Do only what the linter asks for**: delete the unused `simp` argument, the tactic that does nothing, the variable nobody uses. It is not an occasion to rework the proof.
- **`linter.unusedSectionVars` changes statements.** Fixing it drops a hypothesis or an instance that the declaration took from a `variable` without using it. Narrow the `variable` or its `section`, or put `omit [Foo α] in` before a single declaration. The statement becomes stronger, and call sites that passed the binder by name have to follow. Compare `#check @name` before and after, and list the declarations that changed.
- **Fix the mechanical ones with a script**: spaces, long lines, unused `simp` arguments, the suggestions the linters print. Build after each round, and undo the change in the declarations that no longer compile. `linter.style.whitespace` reports one place per declaration and build, so repair the spacing everywhere at once.
- **Watch the memory of the build**: a harmless looking replacement, such as `let` for `letI`, can make the kernel unfold a proof without end.
- **`maxHeartbeats` and `maxRecDepth` are not linters**, but try to do without them as well: many were raised while the proof was being written and are not needed any more. Those that are take another proof, so they stay for the later pass and are [reported](#5-report).

### Namespaces and names

- **The namespace is that of the notion, as in the target's files on it**, and begins with `FFL` where theirs do. The name of the source is not a namespace, and neither is that of a former file. Look in the target before renaming.
- **Taking a namespace away can make names collide**, with each other or with upstream. Two declarations of the same name in the source are often copies of each other: compare them before inventing a second name.
- **Rename a declaration if its name comes from the paper, the history or a former file** (`theorem4_final`), by [style.md](./style.md#naming). Leave the other names to the later pass.
- **Keep a list of the old and new names of the main results.** Papers and the README of the source refer to them.

## 4. Check

- The library builds from a clean state, and the root module imports every file.
- `#check @name` and `#print axioms name` for the main results, under their new names, and `#print` for the definitions, agree with the [record from the start](#1-start-from-a-build-on-the-targets-versions) up to the renaming and the binders dropped for `linter.unusedSectionVars`. **Read the binders as well**: a merge can add or drop an instance without an error. In a large source, compare every declaration, with a script that prints the types and definitions from the environment before and after a step.
- `git grep 'set_option linter'` finds nothing in the library, and it builds without a warning under the target's `leanOptions`.
- Every module of the source is accounted for in the map, and the tree is what the map says.
- Go through the list of files once more as someone who knows only the target. Can you tell from each path what is in the file? Is there still a name that only the author understands?

## 5. Report

Tell the user, or write in the pull request if one was asked for:

- the number of files and lines before and after;
- what was dropped and why, and which upstream result replaced it;
- the old and new names of the main results;
- what had to change besides names and places, with every statement that lost a binder;
- what is left for the later pass: `maxHeartbeats` and `maxRecDepth` that a proof still needs raised, hypotheses that are used but not needed, `theorem` for every lemma, statements that look wrong. **Report these, do not fix them.**

## After this

**An organized source is not yet accepted.** It enters the target by [contributing.md](./contributing.md) like any other work: with an issue for the new mathematics, one topic per pull request, within the size a person can review, starting with what the others depend on. Each names the source and the commit it was taken from, and credits its authors with `Co-Authored-By`. The pass by [refactor.md](./refactor.md) and [style.md](./style.md) comes before that, topic by topic.
