import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location(
    "check_pr_title", pathlib.Path(__file__).with_name("check-pr-title.py")
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

GOOD = [
    "add: Zorn's lemma",
    "add: Kripke completeness of `𝐢𝐆𝐋`",
    "add: finiteness of `S₁`",
    "refactor: `Foo` as a structure",
    "chore: Update dependencies",
    "fix: a literal `$x$` in code",
]

BAD = [
    "",
    " add: Zorn's lemma",
    "add: Zorn's lemma.",
    "add(Order): Zorn's lemma",
    "feat: Zorn's lemma",
    "Zorn's lemma",
    "add: " + "x" * 100,
    "add: finiteness of S₁",
    "add: Σ-completeness",
    "add: Sigma_1 completeness",
    "add: finiteness of $S_1$",
    "add: an unmatched $",
    "add: an unmatched `backtick",
]


class CheckTitle(unittest.TestCase):
    def test_good(self):
        for title in GOOD:
            with self.subTest(title):
                self.assertEqual(module.check(title), [])

    def test_bad(self):
        for title in BAD:
            with self.subTest(title):
                self.assertNotEqual(module.check(title), [])


if __name__ == "__main__":
    unittest.main()
