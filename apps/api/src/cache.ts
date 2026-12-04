import { Bubble } from "@tarjem/shared";
import { z } from "zod";

export const PIPELINE_VERSION = 1;

const Bubbles = z.array(Bubble);

export async function contentHash(tiles: string[]): Promise<string> {
  const data = new TextEncoder().encode(tiles.join("\n"));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function getCached(
  db: D1Database,
  key: { hash: string; src: string; tgt: string },
): Promise<Bubble[] | null> {
  const row = await db
    .prepare(
      "SELECT bubbles FROM translations WHERE image_hash = ? AND src = ? AND tgt = ? AND pipeline_version = ?",
    )
    .bind(key.hash, key.src, key.tgt, PIPELINE_VERSION)
    .first<{ bubbles: string }>();
  if (!row) return null;
  try {
    const parsed = Bubbles.safeParse(JSON.parse(row.bubbles));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function putCached(
  db: D1Database,
  entry: { hash: string; src: string; tgt: string; bubbles: Bubble[]; providerId: string },
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO translations (image_hash, src, tgt, pipeline_version, bubbles, provider_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (image_hash, src, tgt, pipeline_version) DO NOTHING",
    )
    .bind(entry.hash, entry.src, entry.tgt, PIPELINE_VERSION, JSON.stringify(entry.bubbles), entry.providerId, Date.now())
    .run();
}
