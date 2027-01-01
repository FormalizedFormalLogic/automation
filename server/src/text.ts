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
  /** The comments of earlier reviews whose threads are resolved once this one is posted. */
  resolve: number[];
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
/** Leads from a comment back to what was proposed. */
const marker = (record: string, index: number) => `<!-- ffl-automaton:point ${record}/${index} -->`;

export function recordOf(comment: string): { record: string; index: number } | null {
  const match = comment.match(/<!-- ffl-automaton:point ([\w-]+)\/(\d+) -->\s*$/);
  return match && { record: match[1]!, index: Number(match[2]) };
}

export const WORDS = {
  en: {
    language: "English",
    proof: "Proof",
    one: "1 point to consider. It is not a verdict.",
    some: "{} points to consider. None is a verdict.",
    none: "Nothing to point out.",
    checked: "Checked by Lean: the project builds with this change.",
    demonstrated: "Checked by Lean:",
    patch: "The change",
    again: "[Raised before]({}), and still open.",
    closed: "Closed points of earlier reviews that no longer apply:",
    accept: "If this is OK, reply `@ffl-automaton apply` to have it done, built and committed. To have more done with it, write that after the command: `@ffl-automaton apply Also add the corollary for …`. If not, reply `@ffl-automaton reject` with the reason, and later reviews take it into account.",
  },
  ja: {
    language: "Japanese",
    proof: "証明",
    one: "検討してほしい点が 1 件あります．可否の判定ではありません．",
    some: "検討してほしい点が {} 件あります．可否の判定ではありません．",
    none: "指摘はありません．",
    checked: "Lean で確認済み：この変更でプロジェクト全体がビルドできます．",
    demonstrated: "Lean で確認済み：",
    patch: "変更内容",
    again: "[以前の指摘]({})の再掲です．",
    closed: "以前の指摘のうち，当てはまらなくなったので閉じたもの：",
    accept: "OK なら `@ffl-automaton apply` と返信してください．変更を当て，ビルドを確かめてからコミットします．併せてしてほしいことがあれば，`@ffl-automaton apply 更に…の系を追加` のように続けて書いてください．不要なら `@ffl-automaton reject 理由` と返信してください．以後のレビューで考慮します．",
  },
} as const;

export type Point = Finding & { checked: boolean };
/** Where an open point of an earlier review is. */
export interface Earlier {
  comment: number;
  url: string;
}
export type Edit = Finding["edits"][number];
/** The text of a file at the head of the pull request. */
export type Read = (file: string) => string;

export interface Outcome {
  record: string;
  head: string;
  model: string;
  language: Language;
  /** The address of the comment that asked for it, if one did. */
  request: string | null;
  points: Point[];
  /** The open points of earlier reviews, by the index that `previous` of a point refers to. */
  earlier: Earlier[];
  /** Those of them that no longer hold. */
  obsolete: { previous: number; reason: string }[];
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

/** Something long is folded. */
const brief = (text: string, title: string) =>
  text.split("\n").length > 15 ? `<details><summary>${title}</summary>\n\n${text}\n\n</details>` : text;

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

export function writeUp({ record, head, model, language, request, points, earlier, obsolete }: Outcome, diff: string, read: Read): Review {
  const words = WORDS[language];
  const shown = diffLines(diff);
  const comments: Review["comments"] = [];
  const loose: string[] = [];
  const resolve: number[] = [];
  for (const [index, point] of points.entries()) {
    const lines = shown.get(point.file);
    const { start_line: first, line: last } = point;
    const parts = [`**${point.kind}** ${tame(point.comment.trim())}`];
    const before = point.previous === null ? undefined : earlier[point.previous];
    if (before) parts.push(words.again.replace("{}", before.url));
    if (point.checked && point.edits.length) {
      // Not as suggestions of GitHub: those are committed without a build.
      parts.push(brief(fenced(patch(point.edits, read), "diff"), words.patch), words.checked);
    }
    if (point.checked && point.demonstration) {
      const code = fenced(point.demonstration, "lean");
      parts.push(words.demonstrated, brief(code, words.proof));
    }
    const body = parts.join("\n\n");
    if (!lines?.has(last)) {
      loose.push(`\`${point.file.replaceAll("`", "")}:${last}\`\n\n${body}`);
      continue;
    }
    // An answer leaves nothing to do.
    const hint = point.kind === "answer" ? "" : `<sub>${words.accept}</sub>\n\n`;
    const range = first < last && covers(lines, first, last);
    // A point without a line of its own has no thread to answer in, so then the old one stays.
    if (before) resolve.push(before.comment);
    comments.push({
      path: point.file,
      line: last,
      side: "RIGHT",
      ...(range && { start_line: first, start_side: "RIGHT" as const }),
      body: `${body}\n\n${hint}${marker(record, index)}`,
    });
  }
  const closed: string[] = [];
  for (const { previous, reason } of obsolete) {
    const before = earlier[previous];
    // One that is made again is not closed as obsolete, whatever else was said of it.
    if (!before || points.some((point) => point.previous === previous) || resolve.includes(before.comment)) continue;
    resolve.push(before.comment);
    closed.push(`- ${before.url} ${tame(reason.trim().replace(/\s+/g, " "))}`);
  }
  const count = points.length;
  const answers = request ? `<br>In answer to [this request](${request})` : "";
  const body = [
    words[count === 0 ? "none" : count === 1 ? "one" : "some"].replace("{}", String(count)),
    ...loose,
    ...(closed.length ? [`${words.closed}\n\n${closed.join("\n")}`] : []),
    // In English in every language, like the kinds of the points.
    `<sub>Automated review by \`${model}\` at ${head.slice(0, 7)}${answers}</sub>\n${MARKER}`,
  ];
  return { commit_id: head, body: body.join("\n\n"), comments, resolve };
}
