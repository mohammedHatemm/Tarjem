import { z } from "zod";
import { Bubble } from "@tarjem/shared";
import { AiError } from "./types";

export const BubblesPayload = z.object({ bubbles: z.array(Bubble) });

const FENCE = /^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?\s*```$/;

export function parseBubbles(text: string): Bubble[] {
  let body = text.trim();
  const m = FENCE.exec(body);
  if (m) body = (m[1] ?? "").trim();
  if (!body) throw new AiError("invalid_response");
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    throw new AiError("invalid_response");
  }
  return parseBubblesValue(data);
}

export function parseBubblesValue(data: unknown): Bubble[] {
  const r = BubblesPayload.safeParse(data);
  if (!r.success) throw new AiError("invalid_response");
  return r.data.bubbles;
}
