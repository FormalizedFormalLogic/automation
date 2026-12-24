import io
import tarfile
import tempfile
import unittest
from pathlib import Path

import review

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


def finding(**changes):
    return {"kind": "needed", "file": "A.lean", "start_line": 2, "line": 2, "comment": "Is it?",
            "evidence": "", "replacement": None} | changes


def result(*findings):
    return {"repo": "o/r", "pr": 1, "head": "0123456789", "model": "m", "language": "en", "findings": list(findings),
            "diff_lines": {p: sorted(l) for p, l in review.diff_lines(DIFF).items()}}


class DiffLines(unittest.TestCase):
    def test_new_side_only(self):
        self.assertEqual(review.diff_lines(DIFF), {"A.lean": {1, 2, 3, 4, 11}})


class Review(unittest.TestCase):
    def test_never_a_verdict(self):
        self.assertEqual(review.build_review(result())["event"], "COMMENT")
        self.assertIn("Nothing to point out", review.build_review(result())["body"])

    def test_languages(self):
        built = review.build_review(result(finding()) | {"language": "ja"})
        self.assertIn("1 件", built["body"])
        self.assertTrue(built["comments"][0]["body"].startswith("**必要？**"))
        self.assertEqual(review.WORDS["en"].keys(), review.WORDS["ja"].keys())
        self.assertIn("in Japanese.", review.review_prompt("ja"))

    def test_outside_the_diff_goes_to_the_body(self):
        built = review.build_review(result(finding(line=7), finding(file="B.lean")))
        self.assertEqual(built["comments"], [])
        self.assertIn("`A.lean:7`", built["body"])
        self.assertIn("`B.lean:2`", built["body"])

    def test_range_and_suggestion(self):
        comment = review.build_review(result(finding(line=3, replacement="x\n")))["comments"][0]
        self.assertEqual((comment["start_line"], comment["line"]), (2, 3))
        self.assertTrue(comment["body"].endswith("```suggestion\nx\n```"))

    def test_broken_range_has_no_suggestion(self):
        comment = review.build_review(result(finding(line=11, replacement="x")))["comments"][0]
        self.assertNotIn("start_line", comment)
        self.assertNotIn("suggestion", comment["body"])

    def test_tame(self):
        self.assertEqual(review.tame("@a `@b` <!-- ![x]"), "@\u200ba `@b` &lt;!-- !\u200b[x]")

    def test_select(self):
        verdicts = [{"index": 0, "keep": True, "importance": 1}, {"index": 1, "keep": False, "importance": 5},
                    {"index": 2, "keep": True, "importance": 4}, {"index": 9, "keep": True, "importance": 5}]
        self.assertEqual(review.select(["a", "b", "c"], verdicts, 5), ["c", "a"])
        self.assertEqual(review.select(["a", "b", "c"], verdicts, 1), ["c"])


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
            review.unpack(buffer.getvalue(), target)
            self.assertEqual([p.name for p in Path(scratch).rglob("*") if not p.is_dir()], ["a.lean"])

    def test_dependencies(self):
        packages = [
            {"name": "Foundation", "url": "https://github.com/o/Foundation", "rev": "1", "inherited": False},
            {"name": "mathlib", "url": "https://github.com/l/mathlib4.git", "rev": "2", "inherited": True},
            {"name": "aesop", "url": "https://github.com/l/aesop", "rev": "3", "inherited": True},
            {"name": "other", "url": "https://example.com/o/x", "rev": "4", "inherited": False},
        ]
        self.assertEqual(review.dependencies({"packages": packages}), [("o/Foundation", "1"), ("l/mathlib4", "2")])


if __name__ == "__main__":
    unittest.main()
