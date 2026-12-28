import settings from "../config.toml";
import type { Model } from "./models.ts";

export default settings as {
  worker: string;
  owner: string;
  directions: { repository: string; changed_lines: number; repairs: number };
  models: string[];
  max_diff_bytes: number;
  parallel: number;
  siblings: string[];
  points: { total: number; unchecked: number; repairs: number; changed_lines: number };
  rejections: { since: string };
  accept: { changed_lines: number; repairs: number };
  repair: { changed_lines: number; rounds: number; alignments: number; build: number; model: number; job: number };
  limits: { build: number; check: number; model: number; job: number; pause: number; patience: number };
  log: { megabytes: number };
  model: Record<string, Model>;
};
