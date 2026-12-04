import { afterEach, describe, expect, it, vi } from "vitest";
import { createGeminiAdapter } from "../../src/ai/adapters/gemini";
import { BUBBLES_JSON_SCHEMA } from "../../src/ai/schema";
import {
  BUBBLES,
  BUBBLES_JSON,
  INPUT,
  KEY,
  PROMPT,
  echoKeyError,
  expectAiError,
  expectNoKeys,
  fakeFetch,
  geminiOk,
  geminiProvider,
  hang,
  json,
  spyConsole,
} from "./helpers";

const signal = () => AbortSignal.timeout(5000);
const URL_ = "https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("gemini adapter: request", () => {
  it("exposes the provider id", () => {
    const { fetchFn } = fakeFetch(() => geminiOk());
    expect(createGeminiAdapter(geminiProvider({ id: "g1" }), fetchFn).id).toBe("g1");
  });

  it("POSTs {baseUrl}/models/{model}:generateContent with x-goog-api-key, inline image parts and a json_schema generationConfig", async () => {
    const { fetchFn, calls } = fakeFetch(() => geminiOk());
    await createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, signal());

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.method).toBe("POST");
    expect(call.url).toBe(URL_);
    expect(call.headers.get("x-goog-api-key")).toBe(KEY);
    expect(call.headers.get("content-type")).toMatch(/^application\/json/);
    expect(call.body.contents).toEqual([
      {
        role: "user",
        parts: [
          { text: PROMPT },
          { inlineData: { mimeType: "image/webp", data: "AAAA" } },
          { inlineData: { mimeType: "image/png", data: "BBBB" } },
        ],
      },
    ]);
    expect(call.body.generationConfig).toEqual({
      responseMimeType: "application/json",
      responseJsonSchema: BUBBLES_JSON_SCHEMA,
    });
  });

  it("never puts the key in the URL", async () => {
    const { fetchFn, calls } = fakeFetch(() => geminiOk());
    await createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, signal());
    expect(calls[0]!.url).not.toContain(KEY);
    expect(new URL(calls[0]!.url).search).toBe("");
  });

  it("ignores a trailing slash on baseUrl (edge case)", async () => {
    const { fetchFn, calls } = fakeFetch(() => geminiOk());
    await createGeminiAdapter(
      geminiProvider({ baseUrl: "https://generativelanguage.googleapis.com/v1beta/" }),
      fetchFn,
    ).translate(INPUT, PROMPT, signal());
    expect(calls[0]!.url).toBe(URL_);
  });

  it.each([
    "https://example.test/page.png",
    "data:image/png,rawbytes",
    "data:text/plain;base64,AAAA",
    "data:image/png;base64,",
  ])("throws client_error before any fetch for a tile that is not a base64 image data URI: %s (edge case)", async (tile) => {
    const { fetchFn, calls } = fakeFetch(() => geminiOk());
    await expectAiError(
      createGeminiAdapter(geminiProvider(), fetchFn).translate({ ...INPUT, tiles: [tile] }, PROMPT, signal()),
      "client_error",
    );
    expect(calls).toHaveLength(0);
  });
});

describe("gemini adapter: structured-output fallback", () => {
  it("on 400 to json_schema retries the same provider with responseMimeType only", async () => {
    const { fetchFn, calls } = fakeFetch((_c, i) => (i === 0 ? json({ error: "bad" }, 400) : geminiOk()));
    const out = await createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, signal());
    expect(out).toEqual(BUBBLES);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toBe(URL_);
    expect(calls[1]!.body.generationConfig).toEqual({ responseMimeType: "application/json" });
  });

  it("falls back to prompt mode (no generationConfig key) after two 400s", async () => {
    const { fetchFn, calls } = fakeFetch((_c, i) => (i < 2 ? json({ error: "bad" }, 400) : geminiOk()));
    const out = await createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, signal());
    expect(out).toEqual(BUBBLES);
    expect(calls).toHaveLength(3);
    expect(calls[2]!.body).not.toHaveProperty("generationConfig");
    expect(calls[2]!.body.contents).toEqual(calls[0]!.body.contents);
  });

  it("gives client_error when prompt mode also gets 400", async () => {
    const { fetchFn, calls } = fakeFetch(() => json({ error: "bad" }, 400));
    await expectAiError(createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, signal()), "client_error");
    expect(calls).toHaveLength(3);
  });

  it("with supportsJsonSchema: false starts at json_object, then prompt", async () => {
    const { fetchFn, calls } = fakeFetch(() => json({ error: "bad" }, 400));
    await expectAiError(
      createGeminiAdapter(geminiProvider({ supportsJsonSchema: false }), fetchFn).translate(INPUT, PROMPT, signal()),
      "client_error",
    );
    expect(calls).toHaveLength(2);
    expect(calls[0]!.body.generationConfig).toEqual({ responseMimeType: "application/json" });
    expect(calls[1]!.body).not.toHaveProperty("generationConfig");
  });
});

describe("gemini adapter: response handling", () => {
  it("returns bubbles from candidates[0].content.parts text when finishReason is STOP", async () => {
    const { fetchFn } = fakeFetch(() => geminiOk());
    expect(await createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, signal())).toEqual(BUBBLES);
  });

  it("accepts a candidate without finishReason", async () => {
    const { fetchFn } = fakeFetch(() => geminiOk(BUBBLES_JSON, undefined));
    expect(await createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, signal())).toEqual(BUBBLES);
  });

  it("joins the text of all parts before parsing", async () => {
    const half = Math.floor(BUBBLES_JSON.length / 2);
    const { fetchFn } = fakeFetch(() =>
      json({
        candidates: [
          {
            content: { parts: [{ text: BUBBLES_JSON.slice(0, half) }, { text: BUBBLES_JSON.slice(half) }] },
            finishReason: "STOP",
          },
        ],
      }),
    );
    expect(await createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, signal())).toEqual(BUBBLES);
  });

  it("AC10: promptFeedback.blockReason gives blocked", async () => {
    const { fetchFn } = fakeFetch(() => json({ promptFeedback: { blockReason: "SAFETY" } }));
    await expectAiError(createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, signal()), "blocked");
  });

  it("missing or empty candidates give blocked", async () => {
    const a = fakeFetch(() => json({}));
    await expectAiError(createGeminiAdapter(geminiProvider(), a.fetchFn).translate(INPUT, PROMPT, signal()), "blocked");
    const b = fakeFetch(() => json({ candidates: [] }));
    await expectAiError(createGeminiAdapter(geminiProvider(), b.fetchFn).translate(INPUT, PROMPT, signal()), "blocked");
  });

  it.each(["SAFETY", "MAX_TOKENS", "RECITATION"])(
    "finishReason %s gives blocked (edge case)",
    async (finishReason) => {
      const { fetchFn } = fakeFetch(() => geminiOk(BUBBLES_JSON, finishReason));
      await expectAiError(createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, signal()), "blocked");
    },
  );

  it("no text in the parts gives invalid_response", async () => {
    const { fetchFn } = fakeFetch(() =>
      json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: "x" } }] }, finishReason: "STOP" }] }),
    );
    await expectAiError(
      createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, signal()),
      "invalid_response",
    );
  });

  it("text that is not bubble JSON gives invalid_response", async () => {
    const { fetchFn } = fakeFetch(() => geminiOk("not json at all"));
    await expectAiError(
      createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, signal()),
      "invalid_response",
    );
  });
});

describe("gemini adapter: failure mapping", () => {
  it.each([
    [429, "rate_limited"],
    [500, "server_error"],
    [503, "server_error"],
    [401, "client_error"],
    [403, "client_error"],
    [404, "client_error"],
  ] as const)("maps HTTP %i to %s", async (status, reason) => {
    const { fetchFn, calls } = fakeFetch(() => json({ error: "x" }, status));
    await expectAiError(createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, signal()), reason);
    expect(calls).toHaveLength(1);
  });

  it("maps a rejected fetch to network", async () => {
    const fetchFn: typeof fetch = async () => {
      throw new TypeError("dns failure");
    };
    await expectAiError(createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, signal()), "network");
  });

  it("AC7: maps an aborted fetch to timeout", async () => {
    const { fetchFn } = fakeFetch(hang);
    await expectAiError(
      createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, AbortSignal.timeout(30)),
      "timeout",
    );
  });

  it("AC6: the key and upstream body never appear in AiError.message or console output", async () => {
    const con = spyConsole();
    const { fetchFn } = fakeFetch(() => echoKeyError(403));
    const err = await expectAiError(
      createGeminiAdapter(geminiProvider(), fetchFn).translate(INPUT, PROMPT, signal()),
      "client_error",
    );
    expectNoKeys(err.message);
    expect(err.message).not.toContain("UPSTREAM-BODY-MARKER");
    expectNoKeys(con.output());
  });
});
