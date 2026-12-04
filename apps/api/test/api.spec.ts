import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const BASE = "http://tarjem.test";
const HASH = "a".repeat(64);
const TILE = "data:image/webp;base64,AAAA";

describe("GET /api/health", () => {
  it("returns ok", async () => {
    const res = await exports.default.fetch(`${BASE}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, name: "tarjem" });
  });
});

describe("POST /api/translate", () => {
  const post = (body: unknown) =>
    exports.default.fetch(`${BASE}/api/translate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  it("rejects a body that is not JSON", async () => {
    const res = await post("not json");
    expect(res.status).toBe(400);
  });

  it("rejects an unsupported target language", async () => {
    const res = await post({ imageHash: HASH, src: "ko", tgt: "fr", tiles: [TILE] });
    expect(res.status).toBe(400);
  });

  it("rejects an empty tiles list", async () => {
    const res = await post({ imageHash: HASH, src: "ko", tgt: "ar", tiles: [] });
    expect(res.status).toBe(400);
  });

  it("accepts a valid request and, with no AI_PROVIDERS configured, answers 503 ai_not_configured", async () => {
    const res = await post({ imageHash: HASH, src: "ko", tgt: "ar", tiles: [TILE] });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "ai_not_configured" });
  });
});
