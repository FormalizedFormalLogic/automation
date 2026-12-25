// What the worker and the server say to each other.

import { z } from "zod";

export const Language = z.enum(["en", "ja"]);
export type Language = z.infer<typeof Language>;

export const Request = z.object({
  repository: z.string(),
  pr: z.int().positive(),
  language: Language,
});
export type Request = z.infer<typeof Request>;

export const Review = z.object({
  commit_id: z.string(),
  body: z.string(),
  comments: z.array(
    z.object({
      path: z.string(),
      line: z.int(),
      side: z.literal("RIGHT"),
      start_line: z.int().optional(),
      start_side: z.literal("RIGHT").optional(),
      body: z.string(),
    }),
  ),
});
export type Review = z.infer<typeof Review>;

export const Result = z.object({
  repository: z.string(),
  pr: z.int().positive(),
  outcome: z.union([z.object({ review: Review }), z.object({ failure: z.string() })]),
});
export type Result = z.infer<typeof Result>;

export const SIGNATURE = "X-Signature-256";
