// The log: for whoever runs the server, and never shown in public.
//
// Each module writes to a logger of its own. An entry is a line on the standard error, and a line of
// JSON with all its details in a file. What Lean or a model said when it failed is only
// there, as `output`: the files of a job are removed when it ends.
//
// Messages are templates, in which `{name}` stands for a detail. Text from elsewhere must be a detail and
// not part of the template, since it may contain braces.

import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { getRotatingFileSink } from "@logtape/file";
import { configureSync, getConsoleSink, getJsonLinesFormatter, getTextFormatter, type LogRecord } from "@logtape/logtape";
import { redactByPattern } from "@logtape/redaction";
import settings from "./settings.ts";

const SECRETS = ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "CODEX_API_KEY", "GH_TOKEN", "QUEUE_TOKEN", "RESULTS_SECRET"];

/** The most characters of one detail. Code that is compiled can print as much as it likes. */
const LONGEST = 1_000_000;

/** The beginning and the end of a text that is too long. */
function cut(value: unknown): unknown {
  if (typeof value !== "string" || value.length <= LONGEST) return value;
  return `${value.slice(0, LONGEST / 2)}\n[${value.length - LONGEST} characters left out]\n${value.slice(-LONGEST / 2)}`;
}

/** A detail within a message. The formatters would put strings in quotes. */
const shown = (value: unknown) => (typeof value === "string" ? value : (JSON.stringify(value) ?? String(value)));

const json = getJsonLinesFormatter({ properties: "flatten" });
const complete = (record: LogRecord) =>
  json({
    ...record,
    // The details are at the odd places.
    message: [record.message.map((part, i) => (i % 2 ? shown(part) : part)).join("")],
    properties: Object.fromEntries(Object.entries(record.properties).map(([name, value]) => [name, cut(value)])),
  });

const short = getTextFormatter({
  timestamp: "rfc3339",
  value: shown,
  format: ({ timestamp, level, category, message, record }) => {
    const { error, repository, number } = record.properties;
    // The jobs done at the same time mix here.
    const job = repository ? ` ${repository}#${number}` : "";
    return `${timestamp} ${level} ${category}${job}: ${message}${error === undefined ? "" : `\n${Bun.inspect(error)}`}`;
  },
});

/** Log to the standard error, and to the file at `path`. Before this nothing is logged. */
export function startLog(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  const patterns = SECRETS.flatMap((name) => {
    const secret = process.env[name];
    return secret ? [{ pattern: new RegExp(RegExp.escape(secret), "g"), replacement: `[${name}]` }] : [];
  });
  configureSync({
    sinks: {
      // The standard output is for results.
      console: getConsoleSink({ formatter: redactByPattern(short, patterns), levelMap: { trace: "error", debug: "error", info: "error", warning: "error", error: "error", fatal: "error" } }),
      file: getRotatingFileSink(path, {
        maxSize: settings.log.megabytes * 1_000_000,
        maxFiles: 1,
        formatter: redactByPattern(complete, patterns),
        // Written at once, so that nothing is lost if the server is killed.
        bufferSize: 0,
      }),
    },
    loggers: [
      { category: [], sinks: ["console", "file"], lowestLevel: "info" },
      { category: ["logtape", "meta"], lowestLevel: "warning" },
    ],
    contextLocalStorage: new AsyncLocalStorage(),
  });
}
