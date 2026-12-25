// The text of a review as GitHub shows it.

import { structuredPatch } from "diff";
import { z } from "zod";
import type { Finding } from "./prompts.ts";

export const Language = z.enum(["en", "ja"]);
export type Language = z.infer<typeof Language>;

/** A review as the API of GitHub takes it. */
export interface Review {
  commit_id: string;
  body: string;
  comments: {
    path: string;
    line: number;
    side: "RIGHT";
    start_line?: number;
    start_side?: "RIGHT";
    body: string;
  }[];
}

const MARKER = "<!-- ffl-automaton:review -->";

export const WORDS = {
  en: {
    language: "English",
    definition: "Definition",
    needed: "Needed?",
    duplicate: "Duplicate",
    hypothesis: "Hypothesis",
    proof: "Proof",
    text: "Text",
    one: "1 point to consider. It is not a verdict.",
    some: "{} points to consider. None is a verdict.",
    none: "Nothing to point out.",
    footer: "Automated review by `{}` at {}",
    unavailable: "Lean could not be used, so nothing here is checked: {}",
    checked: "Checked by Lean: the project builds with this change.",
    demonstrated: "Checked by Lean:",
    patch: "The change",
  },
  ja: {
    language: "Japanese",
    definition: "定義",
    needed: "必要？",
    duplicate: "重複",
    hypothesis: "仮定",
    proof: "証明",
    text: "文書",
    one: "検討してほしい点が 1 件あります．可否の判定ではありません．",
    some: "検討してほしい点が {} 件あります．可否の判定ではありません．",
    none: "指摘はありません．",
    footer: "`{}` による自動レビュー（{}）",
    unavailable: "Lean を使えなかったため，どの指摘も検証されていません：{}",
    checked: "Lean で確認済み：この変更でプロジェクト全体がビルドできます．",
    demonstrated: "Lean で確認済み：",
    patch: "変更内容",
  },
} as const;

export type Point = Finding & { checked: boolean };
export type Edit = Finding["edits"][number];
/** The text of a file at the head of the pull request. */
export type Read = (file: string) => string;

export interface Outcome {
  head: string;
  model: string;
  language: Language;
  /** Why Lean could not be used, if it could not. */
  problem: string | null;
  points: Point[];
}

/** For each file, the lines of its new version that a diff shows, where GitHub takes comments. */
export function diffLines(diff: string): Map<string, Set<number>> {
  const shown = new Map<string, Set<number>>();
  let [path, line, leftOld, leftNew]: [string | null, number, number, number] = [null, 0, 0, 0];
  for (const row of diff.split("\n")) {
    if (leftOld > 0 || leftNew > 0) {
      const mark = row[0] ?? " ";
      if (mark === "+" || mark === " ") {
        if (path !== null) shown.set(path, (shown.get(path) ?? new Set()).add(line));
        line++;
        leftNew--;
      }
      if (mark === "-" || mark === " ") leftOld--;
    } else if (row.startsWith("+++ ")) {
      path = row.startsWith("+++ b/") ? row.slice(6).replace(/\t$/, "") : null;
    } else {
      const hunk = row.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      if (hunk) [leftOld, line, leftNew] = [Number(hunk[1] ?? 1), Number(hunk[2]), Number(hunk[3] ?? 1)];
    }
  }
  return shown;
}

/** Outside code, keep the model from notifying people, embedding images or hiding text. */
export function tame(text: string): string {
  const parts = text.split(/(```[^]*?```|`[^`\n]*`)/);
  return parts
    .map((part, i) =>
      i % 2 ? part : part.replaceAll("@", "@\u200b").replaceAll("![", "!\u200b[").replaceAll("<", "&lt;"),
    )
    .join("");
}

export function fenced(text: string, kind: string): string {
  const longest = Math.max(2, ...(text.match(/`{3,}/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${kind}\n${text.replace(/^\n+|\n+$/g, "")}\n${fence}`;
}

const folded = (text: string, title: string) =>
  `<details><summary>${title}</summary>\n\n${text}\n\n</details>`;

/** The new text of each edited file. */
export function edited(edits: Edit[], read: Read): Map<string, string> {
  const texts = new Map<string, string>();
  for (const edit of edits) {
    const text = texts.get(edit.file) ?? read(edit.file);
    texts.set(edit.file, text.replace(edit.old, () => edit.new));
  }
  return texts;
}

export function patch(edits: Edit[], read: Read): string {
  return [...edited(edits, read)]
    .flatMap(([file, text]) => [
      `--- a/${file}`,
      `+++ b/${file}`,
      ...structuredPatch(file, file, read(file), text, "", "", { context: 3 }).hunks.flatMap((hunk) => [
        `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
        ...hunk.lines,
      ]),
    ])
    .join("\n");
}

const covers = (lines: Set<number> | undefined, first: number, last: number) => {
  for (let n = first; n <= last; n++) if (!lines?.has(n)) return false;
  return first <= last;
};

/** A single edit within the diff, as whole lines, which GitHub can apply with one click. */
function suggestion(point: Point, read: Read, lines: Set<number> | undefined) {
  const [edit, ...others] = point.edits;
  if (!edit || others.length || edit.file !== point.file) return null;
  const text = read(edit.file);
  const start = text.indexOf(edit.old);
  const end = start + edit.old.length;
  const opening = start && text.lastIndexOf("\n", start - 1) + 1;
  // An edit ending in a line break reaches up to that line, not into the next one.
  const whole = edit.old.endsWith("\n") && edit.new.endsWith("\n");
  const found = text.indexOf("\n", whole ? end - 1 : end);
  const closing = found < 0 ? text.length : found;
  const first = text.slice(0, opening).split("\n").length;
  const last = first + text.slice(opening, closing).split("\n").length - 1;
  if (!covers(lines, first, last)) return null;
  const replacement = text.slice(opening, start) + edit.new + text.slice(end, closing);
  return { first, last, text: replacement.replace(/\n+$/, "") };
}

export function writeUp({ head, model, language, problem, points }: Outcome, diff: string, read: Read): Review {
  const words = WORDS[language];
  const shown = diffLines(diff);
  const comments: Review["comments"] = [];
  const loose: string[] = [];
  for (const point of points) {
    const lines = shown.get(point.file);
    let { start_line: first, line: last } = point;
    const parts = [`**${words[point.kind]}** ${tame(point.comment.trim())}`];
    if (point.checked && point.edits.length) {
      const direct = suggestion(point, read, lines);
      if (direct) {
        [first, last] = [direct.first, direct.last];
        parts.push(fenced(direct.text, "suggestion"));
      } else {
        parts.push(folded(fenced(patch(point.edits, read), "diff"), words.patch));
      }
      parts.push(words.checked);
    }
    if (point.checked && point.demonstration) {
      const code = fenced(point.demonstration, "lean");
      parts.push(words.demonstrated, code.split("\n").length > 15 ? folded(code, words.proof) : code);
    }
    const body = parts.join("\n\n");
    if (!lines?.has(last)) {
      loose.push(`\`${point.file.replaceAll("`", "")}:${last}\`\n\n${body}`);
      continue;
    }
    const range = first < last && covers(lines, first, last);
    comments.push({
      path: point.file,
      line: last,
      side: "RIGHT",
      ...(range && { start_line: first, start_side: "RIGHT" as const }),
      body,
    });
  }
  const count = points.length;
  const body = [
    words[count === 0 ? "none" : count === 1 ? "one" : "some"].replace("{}", String(count)),
    ...loose,
    ...(problem ? [words.unavailable.replace("{}", tame(problem))] : []),
    `<sub>${words.footer.replace("{}", model).replace("{}", head.slice(0, 7))}</sub>\n${MARKER}`,
  ];
  return { commit_id: head, body: body.join("\n\n"), comments };
}
