import { describe, expect, spyOn, test } from "bun:test";
import { FORBIDDEN, LeanError } from "../../src/server/lean.ts";
import type { Finding } from "../../src/server/prompts.ts";
import { apply, select, settle, type Tools } from "../../src/server/review.ts";

const finding = (changes: Partial<Finding> = {}): Finding => ({
  kind: "needed",
  file: "Lib/A.lean",
  start_line: 2,
  line: 2,
  comment: "Is it?",
  evidence: "",
  edits: [],
  demonstration: null,
  ...changes,
});

test("the points kept are ordered by importance", () => {
  const findings = ["a", "b", "c"].map((comment) => finding({ comment }));
  const verdict = (index: number, keep: boolean, importance: number) => ({ index, keep, importance, reason: "" });
  const verdicts = [verdict(0, true, 1), verdict(1, false, 5), verdict(2, true, 4), verdict(9, true, 5)];
  expect(select(findings, verdicts).map(({ comment }) => comment)).toEqual(["c", "a"]);
});

describe("applying edits", () => {
  const files: Record<string, string> = { "Lib/A.lean": "a b b", "lakefile.lean": "a" };
  const read = (file: string) => {
    if (!(file in files)) throw new LeanError(`there is no file ${file}`);
    return files[file]!;
  };
  const change = (...edits: [string, string, string][]) =>
    apply(edits.map(([file, old, replacement]) => ({ file, old, new: replacement })), read, "Lib", 6);

  test("they build on each other", () => {
    const result = change(["Lib/A.lean", "a", "x"], ["Lib/A.lean", "x b b", "y"]);
    expect(result).toEqual(new Map([["Lib/A.lean", "y"]]));
  });

  test("a replacement is taken literally", () => {
    expect(change(["Lib/A.lean", "a", "$& $1"]).get("Lib/A.lean")).toBe("$& $1 b b");
  });

  test.each([
    ["ambiguous", "Lib/A.lean", "b", "x"],
    ["empty", "Lib/A.lean", "", "x"],
    ["without effect", "Lib/A.lean", "a", "a"],
    ["outside the library", "lakefile.lean", "a", "x"],
    ["escaping the library", "Lib/../lakefile.lean", "a", "x"],
    ["of a missing file", "Lib/B.lean", "a", "x"],
    ["too large", "Lib/A.lean", "a", "1\n2\n3\n4\n5\n6"],
  ])("an edit %s is rejected", (_, file, old, replacement) => {
    expect(() => change([file, old, replacement])).toThrow(LeanError);
  });
});

describe("settling a point", () => {
  const proposal = finding({ demonstration: "other" });
  const question = finding();

  /** Checks end as given, and the model answers with the given repairs. */
  async function outcome(checks: boolean[], repairs: Finding[][]) {
    using _ = spyOn(console, "error").mockImplementation(() => {});
    const tools: Tools = {
      language: "en",
      lean: true,
      check: async () => {
        if (!checks.shift()) throw new LeanError("no");
      },
      ask: async (_prompt, schema) => schema.parse({ findings: repairs.shift() }),
    };
    return await settle(finding({ demonstration: "example : True := trivial" }), tools, 2);
  }

  test("what builds is checked", async () => {
    expect(await outcome([true], [])).toMatchObject({ checked: true });
  });
  test("a repair is checked again", async () => {
    expect(await outcome([false, true], [[proposal]])).toMatchObject({ checked: true, demonstration: "other" });
  });
  test("a point given up is dropped", async () => {
    expect(await outcome([false], [[]])).toBeNull();
  });
  test("repairs come to an end", async () => {
    expect(await outcome([false, false, false], [[proposal], [proposal]])).toBeNull();
  });
  test("a question remains unchecked", async () => {
    expect(await outcome([false], [[question]])).toMatchObject({ checked: false });
  });
});

test("a demonstration may not cheat", () => {
  for (const text of ["by sorry", "axiom x : False", "run_cmd x", "#eval 1", "set_option a b", "macro_rules"]) {
    expect(text).toMatch(FORBIDDEN);
  }
  expect("example : IsAxiomatic elaborate := by simp").not.toMatch(FORBIDDEN);
});
