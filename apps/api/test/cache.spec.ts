import type { Bubble } from "@tarjem/shared";
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import sql from "../migrations/0001_translations.sql?raw";
import { PIPELINE_VERSION, contentHash, getCached, putCached } from "../src/cache";
import { BUBBLES } from "./ai/helpers";

const DB = (env as unknown as { DB: D1Database }).DB;

const HASH_1 = "1".repeat(64);
const HASH_2 = "2".repeat(64);

async function rowCount(hash: string): Promise<number> {
  const row = await DB.prepare("SELECT COUNT(*) AS n FROM translations WHERE image_hash = ?")
    .bind(hash)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

async function insertRaw(hash: string, version: number, bubbles: string): Promise<void> {
  await DB.prepare(
    "INSERT INTO translations (image_hash, src, tgt, pipeline_version, bubbles, provider_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(hash, "ko", "ar", version, bubbles, "seed", Date.now())
    .run();
}

beforeAll(async () => {
  await applyD1Migrations(DB, [{ name: "0001_translations", queries: [sql] }]);
});

afterEach(async () => {
  await DB.prepare("DELETE FROM translations").run();
});

describe("PIPELINE_VERSION", () => {
  it("is the number 1", () => {
    expect(PIPELINE_VERSION).toBe(1);
  });
});

describe("contentHash (AC11)", () => {
  it("AC11: returns the lowercase hex SHA-256 of a single tile", async () => {
    expect(await contentHash(["abc"])).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("AC11: joins tiles with a newline, so ['a','b'] hashes as 'a\\nb' and differs from ['ab']", async () => {
    const ab = await contentHash(["a", "b"]);
    const joined = await contentHash(["ab"]);
    expect(ab).toBe("7e18f737311b2dc3b2f269dd78396b0351f14fb66efa879f768cb23181883c78");
    expect(joined).toBe("fb8e20fc2e4c3f248c60c39bd652f3c1347298bb977b8b4d5903b85055620603");
    expect(ab).not.toBe(joined);
  });
});

describe("getCached / putCached against local D1", () => {
  it("getCached returns null when no row exists", async () => {
    expect(await getCached(DB, { hash: HASH_1, src: "ko", tgt: "ar" })).toBeNull();
  });

  it("putCached then getCached returns the stored bubbles for the same key", async () => {
    await putCached(DB, { hash: HASH_1, src: "ko", tgt: "ar", bubbles: BUBBLES, providerId: "A" });
    expect(await getCached(DB, { hash: HASH_1, src: "ko", tgt: "ar" })).toEqual(BUBBLES);
  });

  it("putCached stores JSON bubbles, provider id, the current pipeline version and a millisecond created_at", async () => {
    const before = Date.now();
    await putCached(DB, { hash: HASH_1, src: "ko", tgt: "ar", bubbles: BUBBLES, providerId: "A" });
    const row = await DB.prepare("SELECT * FROM translations WHERE image_hash = ?").bind(HASH_1).first<{
      src: string;
      tgt: string;
      pipeline_version: number;
      bubbles: string;
      provider_id: string;
      created_at: number;
    }>();
    expect(row).not.toBeNull();
    expect(row!.src).toBe("ko");
    expect(row!.tgt).toBe("ar");
    expect(row!.pipeline_version).toBe(PIPELINE_VERSION);
    expect(JSON.parse(row!.bubbles)).toEqual(BUBBLES);
    expect(row!.provider_id).toBe("A");
    expect(row!.created_at).toBeGreaterThanOrEqual(before);
    expect(row!.created_at).toBeLessThanOrEqual(Date.now());
  });

  it("AC3: getCached misses for the same hash with a different tgt or src", async () => {
    await putCached(DB, { hash: HASH_1, src: "ko", tgt: "ar", bubbles: BUBBLES, providerId: "A" });
    expect(await getCached(DB, { hash: HASH_1, src: "ko", tgt: "en" })).toBeNull();
    expect(await getCached(DB, { hash: HASH_1, src: "ja", tgt: "ar" })).toBeNull();
    expect(await getCached(DB, { hash: HASH_2, src: "ko", tgt: "ar" })).toBeNull();
  });

  it("AC7: an empty bubbles list is stored and returned as [] (not null)", async () => {
    await putCached(DB, { hash: HASH_1, src: "ko", tgt: "ar", bubbles: [], providerId: "A" });
    expect(await getCached(DB, { hash: HASH_1, src: "ko", tgt: "ar" })).toEqual([]);
  });

  it("AC12: a double insert of the same key does not throw and keeps exactly one row (first write wins)", async () => {
    const other: Bubble[] = [{ bbox: { x: 0, y: 0, w: 1, h: 1 }, source: "x", translation: "y" }];
    await putCached(DB, { hash: HASH_1, src: "ko", tgt: "ar", bubbles: BUBBLES, providerId: "A" });
    await expect(
      putCached(DB, { hash: HASH_1, src: "ko", tgt: "ar", bubbles: other, providerId: "B" }),
    ).resolves.toBeUndefined();
    expect(await rowCount(HASH_1)).toBe(1);
    expect(await getCached(DB, { hash: HASH_1, src: "ko", tgt: "ar" })).toEqual(BUBBLES);
  });

  it("AC8: getCached returns null when the stored bubbles column is not valid JSON", async () => {
    await insertRaw(HASH_1, PIPELINE_VERSION, "{not json");
    expect(await getCached(DB, { hash: HASH_1, src: "ko", tgt: "ar" })).toBeNull();
  });

  it("AC8: getCached returns null when the stored bubbles JSON fails the Bubble schema", async () => {
    await insertRaw(HASH_1, PIPELINE_VERSION, JSON.stringify([{ bbox: { x: 5 }, source: 1 }]));
    expect(await getCached(DB, { hash: HASH_1, src: "ko", tgt: "ar" })).toBeNull();
  });

  it("AC10: getCached ignores a row for an old pipeline_version (0)", async () => {
    await insertRaw(HASH_1, 0, JSON.stringify(BUBBLES));
    expect(await getCached(DB, { hash: HASH_1, src: "ko", tgt: "ar" })).toBeNull();
  });
});
