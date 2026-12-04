import { z } from "zod";
import { SourceLanguage, TargetLanguage } from "./languages";

/** Bounding box in page-relative units (0..1), so it is independent of image resolution. */
export const BBox = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0).max(1),
  h: z.number().min(0).max(1),
});

/** The one shape every AI adapter must return. */
export const Bubble = z.object({
  bbox: BBox,
  source: z.string(),
  translation: z.string(),
});
export type Bubble = z.infer<typeof Bubble>;

export const TranslateRequest = z.object({
  imageHash: z.string().regex(/^[0-9a-f]{64}$/),
  src: SourceLanguage,
  tgt: TargetLanguage,
  /** Image tiles as data URIs, prepared in the browser (the Worker never re-encodes bytes). */
  tiles: z.array(z.string().startsWith("data:image/")).min(1),
});
export type TranslateRequest = z.infer<typeof TranslateRequest>;

export const TranslateResponse = z.object({
  bubbles: z.array(Bubble),
  cached: z.boolean(),
});
export type TranslateResponse = z.infer<typeof TranslateResponse>;
