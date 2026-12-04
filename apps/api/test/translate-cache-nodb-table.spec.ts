import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import app from "../src/index";
import { ALL_KEYS, BUBBLES, KEY, expectNoKeys, fakeFetch, openaiOk, spyConsole } from "./ai/helpers";

// This file never applies the migration, so the `translations` table does not exist in its D1 storage.
const DB = (env as unknown as { DB: D1Database }).DB;

const TILE_MARKER = "TILE-MARKER-NO-TABLE";
const TILE = `data:image/webp;base64,${TILE_MARKER}`;
const CLIENT_HASH = "e".repeat(64);

const providerA = {
  id: "A",
  kind: "openai-compatible",
  baseUrl: "https://a.test/v1",
  model: "m-a",
  apiKey: KEY,
  priority: 1,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/translate when the translations table is missing (AC9)", () => {
  it("precondition: the translations table really is absent in this file's D1", async () => {
    const row = await DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'translations'").first();
    expect(row).toBeNull();
  });

  it("AC9: cache read and write errors are swallowed and the provider result is returned with 200 cached:false", async () => {
    const con = spyConsole();
    const { fetchFn, calls } = fakeFetch(() => openaiOk());
    vi.spyOn(globalThis, "fetch").mockImplementation(fetchFn);

    const res = await app.request(
      "/api/translate",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ imageHash: CLIENT_HASH, src: "ko", tgt: "ar", tiles: [TILE] }),
      },
      { ...env, AI_PROVIDERS: JSON.stringify([providerA]) },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bubbles: BUBBLES, cached: false });
    expect(calls).toHaveLength(1);

    // Only fixed messages may be logged: never tiles, keys or config.
    const logged = con.output();
    expect(logged).not.toContain(TILE_MARKER);
    expect(logged).not.toContain(CLIENT_HASH);
    expect(logged).not.toContain("a.test");
    expectNoKeys(logged, ALL_KEYS);
  });
});
