import contextlib
import io
import tarfile
import tempfile
import unittest
from pathlib import Path

import lean
import review
import runner
from lean import LeanError

DIFF = """\
diff --git a/A.lean b/A.lean
--- a/A.lean
+++ b/A.lean
@@ -1,3 +1,4 @@
 one
--- removed, not a header
+two
++++ b/not-a-header
 three
@@ -10 +11 @@ section
-old
+new
diff --git a/Gone.lean b/Gone.lean
--- a/Gone.lean
+++ /dev/null
@@ -1 +0,0 @@
-gone
"""


HEAD = {"A.lean": "one\ntwo\n+ b/not-a-header\nthree\n"}
CHANGES = {"removed": [], "added": [], "changed": []}


def finding(**changes):
    return {"kind": "needed", "file": "A.lean", "start_line": 2, "line": 2, "comment": "Is it?", "evidence": "",
            "edits": [], "demonstration": None, "checked": False} | changes


def checked(*edits, **changes):
    edits = [{"file": "A.lean", "old": old, "new": new} for old, new in edits]
    return finding(edits=edits, checked=True, changes=CHANGES, **changes)


class Text(unittest.TestCase):
    def write_up(self, *points, language="en", problem=None):
        result = {"head": "0123456789", "model": "m", "language": language, "problem": problem, "points": list(points)}
        with tempfile.TemporaryDirectory() as head:
            for name, text in HEAD.items():
                (Path(head) / name).write_text(text)
            return review.write_up(result, DIFF, Path(head))

    def test_nothing(self):
        self.assertIn("Nothing to point out", self.write_up()["body"])

    def test_languages(self):
        built = self.write_up(finding(), language="ja")
        self.assertIn("1 件", built["body"])
        self.assertTrue(built["comments"][0]["body"].startswith("**必要？**"))
        self.assertEqual(review.WORDS["en"].keys(), review.WORDS["ja"].keys())

    def test_outside_the_diff_goes_to_the_body(self):
        built = self.write_up(finding(line=7), finding(file="B.lean"))
        self.assertEqual(built["comments"], [])
        self.assertIn("`A.lean:7`", built["body"])
        self.assertIn("`B.lean:2`", built["body"])

    def test_unchecked_says_nothing_of_lean(self):
        self.assertNotIn("Lean", self.write_up(finding())["comments"][0]["body"])
        self.assertIn("nothing here is checked: it is broken", self.write_up(problem="it is broken")["body"])

    def test_one_edit_is_a_suggestion_of_whole_lines(self):
        comment = self.write_up(checked(("wo\n+ b", "WO\n+ c")))["comments"][0]
        self.assertEqual((comment["start_line"], comment["line"]), (2, 3))
        self.assertIn("```suggestion\ntWO\n+ c/not-a-header\n```", comment["body"])
        self.assertIn("No statement or definition changes", comment["body"])

    def test_edit_ending_in_a_line_break_stays_on_its_lines(self):
        comment = self.write_up(checked(("two\n", "2\n")))["comments"][0]
        self.assertNotIn("start_line", comment)
        self.assertIn("```suggestion\n2\n```", comment["body"])

    def test_several_edits_are_a_diff(self):
        body = self.write_up(checked(("one", "1"), ("two", "2")))["comments"][0]["body"]
        self.assertNotIn("suggestion", body)
        self.assertIn("-one\n-two\n+1\n+2", body)

    def test_changed_statements_are_shown(self):
        old, new = ({"name": "f", "kind": "theorem", "signature": s} for s in ("f : A\n  B", "f : C"))
        text = review.describe(CHANGES | {"changed": [(old, new)]}, review.WORDS["en"])
        self.assertIn("- theorem f : A\n-   B\n+ theorem f : C", text)

    def test_fence_is_longer_than_its_content(self):
        self.assertTrue(review.fenced("a ```` b", "lean").startswith("`````lean"))

    def test_tame(self):
        self.assertEqual(review.tame("@a `@b` <!-- ![x]"), "@\u200ba `@b` &lt;!-- !\u200b[x]")


class Points(unittest.TestCase):
    def test_select(self):
        verdicts = [{"index": 0, "keep": True, "importance": 1}, {"index": 1, "keep": False, "importance": 5},
                    {"index": 2, "keep": True, "importance": 4}, {"index": 9, "keep": True, "importance": 5}]
        self.assertEqual(review.select(["a", "b", "c"], verdicts), ["c", "a"])

    def test_apply(self):
        with tempfile.TemporaryDirectory() as scratch:
            head = Path(scratch)
            (head / "Lib").mkdir()
            (head / "Lib/A.lean").write_text("a b b")
            (head / "lakefile.lean").write_text("a")

            def apply(*edits):
                return review.apply([dict(zip(("file", "old", "new"), e)) for e in edits], head, "Lib")

            self.assertEqual(apply(("Lib/A.lean", "a", "x"), ("Lib/A.lean", "x b b", "y")), {"Lib/A.lean": "y"})
            for bad in [("Lib/A.lean", "b", "x"), ("Lib/A.lean", "", "x"), ("Lib/A.lean", "a", "a"),
                        ("lakefile.lean", "a", "x"), ("Lib/../lakefile.lean", "a", "x"), ("Lib/B.lean", "a", "x")]:
                with self.assertRaises(LeanError):
                    apply(bad)

    def test_settle(self):
        class Fake(review.Reviewer):
            def __init__(self, outcomes, answers):
                self.config, self.deadline, self.checks = {"points": {"repairs": 2}}, float("inf"), 0
                self.language, self.workspace, self.project = "en", Path("/nowhere"), self
                self.library, self.outcomes, self.answers = "Lib", outcomes, answers

            def check(self, *_):
                if self.outcomes.pop(0):
                    return CHANGES
                raise LeanError("no")

            def ask(self, *_):
                return {"findings": self.answers.pop(0)}

        def settle(outcomes, answers):
            with contextlib.redirect_stdout(io.StringIO()):
                return Fake(outcomes, answers).settle(finding(demonstration="example : True := trivial"))

        proposal = finding(demonstration="other")
        self.assertTrue(settle([True], [])["checked"])
        self.assertEqual(settle([False, True], [[proposal]])["demonstration"], "other")
        self.assertIsNone(settle([False], [[]]))
        self.assertIsNone(settle([False] * 3, [[proposal]] * 2))
        self.assertFalse(settle([False], [[finding()]])["checked"])


class Checks(unittest.TestCase):
    def test_compare(self):
        def declaration(name, **changes):
            return {name: {"name": name, "kind": "theorem", "type": "1", "body": "0"} | changes}

        before = declaration("a") | declaration("b") | declaration("c")
        after = declaration("a") | declaration("b", type="2") | declaration("d")
        changes = lean.compare(before, after)
        self.assertEqual([d["name"] for d in changes["removed"]], ["c"])
        self.assertEqual([d["name"] for d in changes["added"]], ["d"])
        self.assertEqual([new["name"] for _, new in changes["changed"]], ["b"])

    def test_forbidden(self):
        for text in ("by sorry", "axiom x : False", "run_cmd x", "#eval 1", "set_option a b", "macro_rules"):
            self.assertTrue(lean.FORBIDDEN.search(text), text)
        self.assertFalse(lean.FORBIDDEN.search("example : IsAxiomatic elaborate := by simp"))


class Sources(unittest.TestCase):
    def test_unpack_skips_links_and_escapes(self):
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w:gz") as tar:
            for name in ("top/a.lean", "top/../../evil"):
                info = tarfile.TarInfo(name)
                info.size = 1
                tar.addfile(info, io.BytesIO(b"x"))
            link = tarfile.TarInfo("top/link")
            link.type, link.linkname = tarfile.SYMTYPE, "/proc/self/environ"
            tar.addfile(link)
        with tempfile.TemporaryDirectory() as scratch:
            target = Path(scratch) / "deep" / "tree"
            review.unpack(buffer.getvalue(), target, strip=1)
            self.assertEqual([p.name for p in Path(scratch).rglob("*") if not p.is_dir()], ["a.lean"])

    def test_configuration_of_models_is_left_out(self):
        self.assertFalse(review.readable("a/CLAUDE.md"))
        self.assertFalse(review.readable("a/.claude/settings.json"))
        self.assertTrue(review.readable("AGENTS.md"))

    def test_signature(self):
        # The example in GitHub's documentation of webhook signatures.
        expected = "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17"
        self.assertEqual(runner.sign("It's a Secret to Everybody", b"Hello, World!"), expected)


if __name__ == "__main__":
    unittest.main()
