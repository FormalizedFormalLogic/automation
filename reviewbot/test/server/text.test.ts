import { describe, expect, test } from "bun:test";
import { diffLines, fenced, type Outcome, type Point, tame, WORDS, writeUp } from "../../src/server/text.ts";

const DIFF = `\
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
`;
const read = () => "one\ntwo\n+ b/not-a-header\nthree\n";

const point = (changes: Partial<Point> = {}): Point => ({
  kind: "needed",
  file: "A.lean",
  start_line: 2,
  line: 2,
  comment: "Is it?",
  evidence: "",
  edits: [],
  demonstration: null,
  checked: false,
  ...changes,
});
const change = (...edits: [string, string][]) =>
  point({ checked: true, edits: edits.map(([old, replacement]) => ({ file: "A.lean", old, new: replacement })) });

const write = (points: Point[], changes: Partial<Outcome> = {}) =>
  writeUp({ head: "0123456789", model: "m", language: "en", problem: null, points, ...changes }, DIFF, read);

test("the lines a diff shows", () => {
  expect(diffLines(DIFF)).toEqual(new Map([["A.lean", new Set([1, 2, 3, 4, 11])]]));
});

describe("the review", () => {
  test("may have nothing to say", () => {
    const { body, comments } = write([]);
    expect(body).toContain("Nothing to point out");
    expect(comments).toEqual([]);
  });

  test("is in the language asked for", () => {
    const { body, comments } = write([point()], { language: "ja" });
    expect(body).toContain("1 件");
    expect(comments[0]!.body).toStartWith("**必要？**");
    expect(Object.keys(WORDS.ja)).toEqual(Object.keys(WORDS.en));
  });

  test("has in its body what is outside the diff", () => {
    const { body, comments } = write([point({ line: 7 }), point({ file: "B.lean" })]);
    expect(comments).toEqual([]);
    expect(body).toContain("`A.lean:7`");
    expect(body).toContain("`B.lean:2`");
  });

  test("claims no check that was not made", () => {
    expect(write([point()]).comments[0]!.body).not.toContain("Lean");
    expect(write([], { problem: "it is broken" }).body).toContain("nothing here is checked: it is broken");
  });
});

describe("a change", () => {
  test("in one place is a suggestion of whole lines", () => {
    const [comment] = write([change(["wo\n+ b", "WO\n+ c"])]).comments;
    expect(comment).toMatchObject({ start_line: 2, line: 3 });
    expect(comment!.body).toContain("```suggestion\ntWO\n+ c/not-a-header\n```");
  });

  test("ending in a line break stays on its lines", () => {
    const [comment] = write([change(["two\n", "2\n"])]).comments;
    expect(comment).toMatchObject({ line: 2 });
    expect(comment).not.toHaveProperty("start_line");
    expect(comment!.body).toContain("```suggestion\n2\n```");
  });

  test("on the first line is a suggestion too", () => {
    const [comment] = write([change(["one", "1"])]).comments;
    expect(comment).toMatchObject({ line: 1 });
    expect(comment!.body).toContain("```suggestion\n1\n```");
  });

  test("in several places is a diff", () => {
    const { body } = write([change(["one", "1"], ["two", "2"])]).comments[0]!;
    expect(body).not.toContain("suggestion");
    expect(body).toContain("-one\n-two\n+1\n+2");
  });
});

test("a fence is longer than what it holds", () => {
  expect(fenced("a ```` b", "lean")).toStartWith("`````lean");
});

test("the model notifies nobody and hides nothing", () => {
  expect(tame("@a `@b` <!-- ![x]")).toBe("@\u200ba `@b` &lt;!-- !\u200b[x]");
});
