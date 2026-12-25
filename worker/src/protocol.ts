// What the worker and the server say to each other. Only types and a constant, so that both can use
// it without sharing a package. Each side knows the other by a secret, and does not check the shape.

export type Language = "en" | "ja";

export interface Request {
  repository: string;
  pr: number;
  language: Language;
}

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

export interface Result {
  repository: string;
  pr: number;
  outcome: { review: Review } | { failure: string };
}

export const SIGNATURE = "X-Signature-256";
