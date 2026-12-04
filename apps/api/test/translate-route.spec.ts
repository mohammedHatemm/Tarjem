import { TranslateResponse } from "@tarjem/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import app from "../src/index";
import {
  ALL_KEYS,
  BUBBLES,
  KEY,
  KEY_B,
  KEY_C,
  echoKeyError,
  expectNoKeys,
  fakeFetch,
  json,
  openaiOk,
  spyConsole,
  type Call,
  type Handler,
} from "./ai/helpers";

const HASH = "b".repeat(64);
const TILE = "data:image/webp;base64,AAAA";
const VALID = { imageHash: HASH, src: "ko", tgt: "ar", tiles: [TILE] };

const providerA = {
  id: "A",
  kind: "openai-compatible",
  baseUrl: "https://a.test/v1",
  model: "m-a",
  apiKey: KEY,
  priority: 1,
};
const providerB = {
  id: "B",
  kind: "openai-compatible",
  baseUrl: "https://b.test/v1",
  model: "m-b",
  apiKey: KEY_B,
  priority: 2,
};
const providerC = {
  id: "C",
  kind: "custom-http",
  baseUrl: "https://c.test/run",
  apiKey: KEY_C,
  priority: 3,
  authHeader: "x-api-key",
};

function mockFetch(handler: Handler): Call[] {
  const { fetchFn, calls } = fakeFetch(handler);
  vi.spyOn(globalThis, "fetch").mockImplementation(fetchFn);
  return calls;
}

function byHost(map: Record<string, (call: Call) => Response | Promise<Response>>): Call[] {
  return mockFetch((call) => {
    const host = new URL(call.url).host;
    const r = map[host];
    if (!r) throw new Error(`unexpected host ${host}`);
    return r(call);
  });
}

function post(body: unknown, env: Record<string, string>) {
  return app.request(
    "/api/translate",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    },
    env,
  );
}

const envWith = (providers: unknown[], extra: Record<string, string> = {}) => ({
  AI_PROVIDERS: JSON.stringify(providers),
  ...extra,
});

function headersText(res: Response): string {
  return [...res.headers.entries()].map(([k, v]) => `${k}: ${v}`).join("\n");
}

async function expectNoLeak(res: Response): Promise<string> {
  const body = await res.text();
  expectNoKeys(body);
  expectNoKeys(headersText(res));
  expect(body).not.toContain("UPSTREAM-BODY-MARKER");
  return body;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/translate with AI providers", () => {
  it("AC1: returns 200 { bubbles, cached: false } matching the provider output", async () => {
    const calls = byHost({ "a.test": () => openaiOk() });
    const res = await post(VALID, envWith([providerA]));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ bubbles: BUBBLES, cached: false });
    expect(TranslateResponse.safeParse(body).success).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://a.test/v1/chat/completions");
  });

  it("edge case: { bubbles: [] } from the provider gives 200 with an empty list", async () => {
    byHost({ "a.test": () => openaiOk('{"bubbles":[]}') });
    const res = await post(VALID, envWith([providerA]));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bubbles: [], cached: false });
  });

  it("edge case: fenced JSON from the provider is accepted", async () => {
    byHost({ "a.test": () => openaiOk("```json\n" + JSON.stringify({ bubbles: BUBBLES }) + "\n```") });
    const res = await post(VALID, envWith([providerA]));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bubbles: BUBBLES, cached: false });
  });

  it("AC2: falls back from a 429 provider to the next by priority", async () => {
    const calls = byHost({ "a.test": () => json({ error: "rate" }, 429), "b.test": () => openaiOk() });
    const res = await post(VALID, envWith([providerB, providerA]));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ bubbles: BUBBLES, cached: false });
    expect(calls.map((c) => new URL(c.url).host)).toEqual(["a.test", "b.test"]);
  });

  it("AC4: every provider fails -> 502 with one {provider, reason} per provider in order and no key anywhere", async () => {
    byHost({
      "a.test": () => echoKeyError(401, KEY),
      "b.test": () => json({ error: `server exploded ${KEY_B} UPSTREAM-BODY-MARKER` }, 500),
      "c.test": () => json({ error: "slow down" }, 429),
    });
    const res = await post(VALID, envWith([providerC, providerB, providerA]));

    expect(res.status).toBe(502);
    const text = await expectNoLeak(res);
    expect(JSON.parse(text)).toEqual({
      error: "all_providers_failed",
      attempts: [
        { provider: "A", reason: "client_error" },
        { provider: "B", reason: "server_error" },
        { provider: "C", reason: "rate_limited" },
      ],
    });
  });

  it("AC9: a disabled provider is never called by the route", async () => {
    const calls = byHost({ "a.test": () => openaiOk(), "b.test": () => openaiOk() });
    const res = await post(VALID, envWith([{ ...providerA, enabled: false }, providerB]));
    expect(res.status).toBe(200);
    expect(calls.map((c) => new URL(c.url).host)).toEqual(["b.test"]);
  });

  it("returns 503 ai_not_configured when every provider is disabled", async () => {
    const calls = byHost({ "a.test": () => openaiOk() });
    const res = await post(VALID, envWith([{ ...providerA, enabled: false }]));
    expect(res.status).toBe(503);
    const text = await expectNoLeak(res);
    expect(JSON.parse(text)).toEqual({ error: "ai_not_configured" });
    expect(calls).toHaveLength(0);
  });

  it("uses PROMPT_TEMPLATE from env when set", async () => {
    const calls = byHost({ "c.test": () => json({ bubbles: BUBBLES }) });
    const res = await post(VALID, envWith([providerC], { PROMPT_TEMPLATE: "Translate {{src}} into {{tgt}} as JSON." }));
    expect(res.status).toBe(200);
    expect(calls[0]!.body.prompt).toBe("Translate ko into ar as JSON.");
  });

  it("keeps the 400 validation and calls no provider for an invalid request", async () => {
    const calls = byHost({ "a.test": () => openaiOk() });
    const env = envWith([providerA]);
    expect((await post("not json", env)).status).toBe(400);
    expect((await post({ ...VALID, tgt: "fr" }, env)).status).toBe(400);
    expect((await post({ ...VALID, tiles: [] }, env)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe("POST /api/translate when AI_PROVIDERS is not usable (AC8)", () => {
  it("returns 503 ai_not_configured when AI_PROVIDERS is missing", async () => {
    const calls = byHost({});
    const res = await post(VALID, {});
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "ai_not_configured" });
    expect(calls).toHaveLength(0);
  });

  it("returns 503 ai_not_configured for AI_PROVIDERS that is not valid JSON, without echoing it", async () => {
    const calls = byHost({});
    const raw = `[{"id":"A","kind":"openai-compatible","baseUrl":"https://leak-host.test","apiKey":"${KEY}"`;
    const res = await post(VALID, { AI_PROVIDERS: raw });
    expect(res.status).toBe(503);
    const text = await expectNoLeak(res);
    expect(JSON.parse(text)).toEqual({ error: "ai_not_configured" });
    expect(text).not.toContain("leak-host.test");
    expect(calls).toHaveLength(0);
  });

  it("returns 503 ai_not_configured for AI_PROVIDERS that fails validation, without echoing it", async () => {
    const calls = byHost({});
    const raw = JSON.stringify([{ ...providerA, kind: "not-a-kind", baseUrl: "https://leak-host.test/v1" }]);
    const res = await post(VALID, { AI_PROVIDERS: raw });
    expect(res.status).toBe(503);
    const text = await expectNoLeak(res);
    expect(JSON.parse(text)).toEqual({ error: "ai_not_configured" });
    expect(text).not.toContain("leak-host.test");
    expect(text).not.toContain("not-a-kind");
    expect(calls).toHaveLength(0);
  });

  it("returns 503 ai_not_configured when AI_PROVIDERS is JSON but not an array", async () => {
    byHost({});
    const res = await post(VALID, { AI_PROVIDERS: JSON.stringify(providerA) });
    expect(res.status).toBe(503);
    const text = await expectNoLeak(res);
    expect(JSON.parse(text)).toEqual({ error: "ai_not_configured" });
  });
});

describe("POST /api/translate never leaks keys (AC6)", () => {
  it("no key in body, headers, or console on success", async () => {
    const con = spyConsole();
    byHost({ "a.test": () => openaiOk() });
    const res = await post(VALID, envWith([providerA]));
    expect(res.status).toBe(200);
    await expectNoLeak(res);
    expectNoKeys(con.output(), ALL_KEYS);
  });

  it("no key or upstream body in body, headers, or console on failure (edge case: upstream error echoes the key)", async () => {
    const con = spyConsole();
    byHost({
      "a.test": () => echoKeyError(401, KEY),
      "b.test": () => echoKeyError(403, KEY_B),
      "c.test": () => {
        throw new TypeError(`network down`);
      },
    });
    const res = await post(VALID, envWith([providerA, providerB, providerC]));
    expect(res.status).toBe(502);
    await expectNoLeak(res);
    const logged = con.output();
    expectNoKeys(logged, ALL_KEYS);
    expect(logged).not.toContain("UPSTREAM-BODY-MARKER");
  });

  it("no key in console output when AI_PROVIDERS is malformed", async () => {
    const con = spyConsole();
    byHost({});
    const res = await post(VALID, { AI_PROVIDERS: `{"apiKey":"${KEY}",` });
    expect(res.status).toBe(503);
    await expectNoLeak(res);
    expectNoKeys(con.output(), ALL_KEYS);
  });
});
