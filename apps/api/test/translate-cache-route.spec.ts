import { TranslateResponse, type Bubble } from "@tarjem/shared";
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import sql from "../migrations/0001_translations.sql?raw";
import { PIPELINE_VERSION } from "../src/cache";
import app from "../src/index";
import { BUBBLES, KEY, fakeFetch, json, openaiOk, type Call, type Handler } from "./ai/helpers";

const DB = (env as unknown as { DB: D1Database }).DB;

const CLIENT_HASH = "c".repeat(64);
const OTHER_CLIENT_HASH = "d".repeat(64);

const providerA = {
  id: "A",
  kind: "openai-compatible",
  baseUrl: "https://a.test/v1",
  model: "m-a",
  apiKey: KEY,
  priority: 1,
};
const AI_PROVIDERS = JSON.stringify([providerA]);

const OTHER_BUBBLES: Bubble[] = [
  { bbox: { x: 0.5, y: 0.5, w: 0.2, h: 0.2 }, source: "그래", translation: "حسنا" },
];

/** Independent SHA-256 of tiles.join("\n") so row assertions do not rely on the unit under test. */
async function sha256Hex(tiles: string[]): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(tiles.join("\n")));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function tile(label: string): string {
  return `data:image/webp;base64,${btoa(label)}`;
}

function mockFetch(handler: Handler): Call[] {
  const { fetchFn, calls } = fakeFetch(handler);
  vi.spyOn(globalThis, "fetch").mockImplementation(fetchFn);
  return calls;
}

function providerReturns(content: string = JSON.stringify({ bubbles: BUBBLES })): Call[] {
  return mockFetch((call) => {
    const host = new URL(call.url).host;
    if (host !== "a.test") throw new Error(`unexpected host ${host}`);
    return openaiOk(content);
  });
}

interface Body {
  imageHash?: string;
  src?: string;
  tgt?: string;
  tiles: string[];
}

function post(body: Body, bindings: Record<string, unknown>) {
  return app.request(
    "/api/translate",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ imageHash: CLIENT_HASH, src: "ko", tgt: "ar", ...body }),
    },
    bindings,
  );
}

const withAi = () => ({ ...env, AI_PROVIDERS });

async function rows(tiles: string[], src = "ko", tgt = "ar", version: number = PIPELINE_VERSION) {
  const hash = await sha256Hex(tiles);
  const res = await DB.prepare(
    "SELECT bubbles, provider_id FROM translations WHERE image_hash = ? AND src = ? AND tgt = ? AND pipeline_version = ?",
  )
    .bind(hash, src, tgt, version)
    .all<{ bubbles: string; provider_id: string }>();
  return res.results;
}

async function totalRows(): Promise<number> {
  const row = await DB.prepare("SELECT COUNT(*) AS n FROM translations").first<{ n: number }>();
  return row?.n ?? 0;
}

async function seed(tiles: string[], version: number, bubbles: string): Promise<void> {
  await DB.prepare(
    "INSERT INTO translations (image_hash, src, tgt, pipeline_version, bubbles, provider_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(await sha256Hex(tiles), "ko", "ar", version, bubbles, "seed", Date.now())
    .run();
}

beforeAll(async () => {
  await applyD1Migrations(DB, [{ name: "0001_translations", queries: [sql] }]);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await DB.prepare("DELETE FROM translations").run();
});

describe("POST /api/translate with the D1 cache", () => {
  it("AC1: an empty cache and a working provider give 200 cached:false and exactly one row for hash/src/tgt/version", async () => {
    const tiles = [tile("ac1-a"), tile("ac1-b")];
    const calls = providerReturns();

    const res = await post({ tiles }, withAi());

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ bubbles: BUBBLES, cached: false });
    expect(TranslateResponse.safeParse(body).success).toBe(true);
    expect(calls).toHaveLength(1);
    const found = await rows(tiles);
    expect(found).toHaveLength(1);
    expect(JSON.parse(found[0]!.bubbles)).toEqual(BUBBLES);
    expect(await totalRows()).toBe(1);
  });

  it("AC2: the same tiles, src and tgt again give 200 cached:true with the same bubbles and no provider fetch", async () => {
    const tiles = [tile("ac2")];
    providerReturns();
    const first = await post({ tiles }, withAi());
    expect(first.status).toBe(200);
    vi.restoreAllMocks();

    const calls = providerReturns(JSON.stringify({ bubbles: OTHER_BUBBLES }));
    const second = await post({ tiles }, withAi());

    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ bubbles: BUBBLES, cached: true });
    expect(calls).toHaveLength(0);
  });

  it("AC3: the same tiles with a different tgt is a miss and calls the provider", async () => {
    const tiles = [tile("ac3-tgt")];
    providerReturns();
    expect((await post({ tiles, tgt: "ar" }, withAi())).status).toBe(200);
    vi.restoreAllMocks();

    const calls = providerReturns(JSON.stringify({ bubbles: OTHER_BUBBLES }));
    const res = await post({ tiles, tgt: "en" }, withAi());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bubbles: OTHER_BUBBLES, cached: false });
    expect(calls).toHaveLength(1);
    expect(await rows(tiles, "ko", "en")).toHaveLength(1);
    expect(await rows(tiles, "ko", "ar")).toHaveLength(1);
  });

  it("AC3: the same tiles with a different src is a miss and calls the provider", async () => {
    const tiles = [tile("ac3-src")];
    providerReturns();
    expect((await post({ tiles, src: "ko" }, withAi())).status).toBe(200);
    vi.restoreAllMocks();

    const calls = providerReturns(JSON.stringify({ bubbles: OTHER_BUBBLES }));
    const res = await post({ tiles, src: "ja" }, withAi());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bubbles: OTHER_BUBBLES, cached: false });
    expect(calls).toHaveLength(1);
  });

  it("AC4: different tiles with the same client imageHash is a miss, because the key comes from the tiles", async () => {
    providerReturns();
    expect((await post({ tiles: [tile("ac4-first")], imageHash: CLIENT_HASH }, withAi())).status).toBe(200);
    vi.restoreAllMocks();

    const calls = providerReturns(JSON.stringify({ bubbles: OTHER_BUBBLES }));
    const res = await post({ tiles: [tile("ac4-second")], imageHash: CLIENT_HASH }, withAi());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bubbles: OTHER_BUBBLES, cached: false });
    expect(calls).toHaveLength(1);
    expect(await rows([tile("ac4-second")])).toHaveLength(1);
  });

  it("AC4: the same tiles with a different client imageHash is still a hit", async () => {
    const tiles = [tile("ac4-same-tiles")];
    providerReturns();
    expect((await post({ tiles, imageHash: CLIENT_HASH }, withAi())).status).toBe(200);
    vi.restoreAllMocks();

    const calls = providerReturns(JSON.stringify({ bubbles: OTHER_BUBBLES }));
    const res = await post({ tiles, imageHash: OTHER_CLIENT_HASH }, withAi());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bubbles: BUBBLES, cached: true });
    expect(calls).toHaveLength(0);
  });

  it("AC5: a cached page with AI_PROVIDERS missing returns 200 cached:true, not 503", async () => {
    const tiles = [tile("ac5")];
    providerReturns();
    expect((await post({ tiles }, withAi())).status).toBe(200);
    vi.restoreAllMocks();

    const calls = providerReturns();
    const res = await post({ tiles }, { DB });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bubbles: BUBBLES, cached: true });
    expect(calls).toHaveLength(0);
  });

  it("AC6: every provider failing gives 502 and writes no row", async () => {
    const tiles = [tile("ac6")];
    mockFetch(() => json({ error: "boom" }, 500));

    const res = await post({ tiles }, withAi());

    expect(res.status).toBe(502);
    expect(await totalRows()).toBe(0);
  });

  it("AC6: a 503 ai_not_configured on a miss writes no row", async () => {
    const tiles = [tile("ac6-503")];
    const calls = providerReturns();

    const res = await post({ tiles }, { DB });

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "ai_not_configured" });
    expect(calls).toHaveLength(0);
    expect(await totalRows()).toBe(0);
  });

  it("AC7: a provider result of { bubbles: [] } is cached, so the second call is cached:true with []", async () => {
    const tiles = [tile("ac7")];
    providerReturns('{"bubbles":[]}');
    const first = await post({ tiles }, withAi());
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ bubbles: [], cached: false });
    vi.restoreAllMocks();

    const calls = providerReturns();
    const second = await post({ tiles }, withAi());

    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ bubbles: [], cached: true });
    expect(calls).toHaveLength(0);
  });

  it("AC8: a row with invalid JSON in bubbles is a miss and the provider result is returned with cached:false", async () => {
    const tiles = [tile("ac8-json")];
    await seed(tiles, PIPELINE_VERSION, "{not json");
    const calls = providerReturns();

    const res = await post({ tiles }, withAi());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bubbles: BUBBLES, cached: false });
    expect(calls).toHaveLength(1);
  });

  it("AC8: a row whose bubbles fail the Bubble schema is a miss and the provider result is returned with cached:false", async () => {
    const tiles = [tile("ac8-schema")];
    await seed(tiles, PIPELINE_VERSION, JSON.stringify([{ bbox: { x: 9 }, source: 1, translation: null }]));
    const calls = providerReturns();

    const res = await post({ tiles }, withAi());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bubbles: BUBBLES, cached: false });
    expect(calls).toHaveLength(1);
  });

  it("AC10: a row for pipeline_version 0 is a miss; the provider is called and a current-version row is written", async () => {
    const tiles = [tile("ac10")];
    await seed(tiles, 0, JSON.stringify(OTHER_BUBBLES));
    const calls = providerReturns();

    const res = await post({ tiles }, withAi());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bubbles: BUBBLES, cached: false });
    expect(calls).toHaveLength(1);
    const current = await rows(tiles, "ko", "ar", PIPELINE_VERSION);
    expect(current).toHaveLength(1);
    expect(JSON.parse(current[0]!.bubbles)).toEqual(BUBBLES);
  });

  it("with no DB binding the cache is skipped: two identical calls both reach the provider and nothing is stored", async () => {
    const tiles = [tile("no-db")];
    const calls = providerReturns();

    const first = await post({ tiles }, { AI_PROVIDERS });
    const second = await post({ tiles }, { AI_PROVIDERS });

    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ bubbles: BUBBLES, cached: false });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ bubbles: BUBBLES, cached: false });
    expect(calls).toHaveLength(2);
    expect(await totalRows()).toBe(0);
  });

  it("body validation still returns 400 before any cache or provider work", async () => {
    const calls = providerReturns();
    const res = await post({ tiles: [], imageHash: CLIENT_HASH }, withAi());
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
    expect(await totalRows()).toBe(0);
  });
});
