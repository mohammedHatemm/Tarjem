import { afterEach, describe, expect, it, vi } from "vitest";
import { createOpenAIAdapter } from "../../src/ai/adapters/openai";
import { BUBBLES_JSON_SCHEMA } from "../../src/ai/schema";
import {
  BUBBLES,
  INPUT,
  KEY,
  PROMPT,
  TILE,
  TILE_2,
  echoKeyError,
  expectAiError,
  expectNoKeys,
  fakeFetch,
  hang,
  json,
  openaiOk,
  openaiProvider,
  spyConsole,
  text,
} from "./helpers";

const signal = () => AbortSignal.timeout(5000);

const JSON_SCHEMA_FORMAT = {
  type: "json_schema",
  json_schema: { name: "bubbles", strict: true, schema: BUBBLES_JSON_SCHEMA },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("openai-compatible adapter: request", () => {
  it("exposes the provider id", () => {
    const { fetchFn } = fakeFetch(() => openaiOk());
    expect(createOpenAIAdapter(openaiProvider({ id: "my-oa" }), fetchFn).id).toBe("my-oa");
  });

  it("POSTs {baseUrl}/chat/completions with bearer auth, JSON content type, and the json_schema body", async () => {
    const { fetchFn, calls } = fakeFetch(() => openaiOk());
    await createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal());

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.method).toBe("POST");
    expect(call.url).toBe("https://api.openai.test/v1/chat/completions");
    expect(call.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(call.headers.get("content-type")).toMatch(/^application\/json/);
    expect(call.body.model).toBe("gpt-test");
    expect(call.body.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "text", text: PROMPT },
          { type: "image_url", image_url: { url: TILE } },
          { type: "image_url", image_url: { url: TILE_2 } },
        ],
      },
    ]);
    expect(call.body.response_format).toEqual(JSON_SCHEMA_FORMAT);
  });

  it("ignores a trailing slash on baseUrl (edge case)", async () => {
    const { fetchFn, calls } = fakeFetch(() => openaiOk());
    await createOpenAIAdapter(openaiProvider({ baseUrl: "https://api.openai.test/v1/" }), fetchFn).translate(
      INPUT,
      PROMPT,
      signal(),
    );
    expect(calls[0]!.url).toBe("https://api.openai.test/v1/chat/completions");
  });
});

describe("openai-compatible adapter: success", () => {
  it("returns the bubbles parsed from choices[0].message.content", async () => {
    const { fetchFn } = fakeFetch(() => openaiOk());
    const out = await createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal());
    expect(out).toEqual(BUBBLES);
  });

  it("accepts fenced JSON content", async () => {
    const { fetchFn } = fakeFetch(() => openaiOk("```json\n" + JSON.stringify({ bubbles: BUBBLES }) + "\n```"));
    const out = await createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal());
    expect(out).toEqual(BUBBLES);
  });

  it("returns [] for { bubbles: [] }", async () => {
    const { fetchFn } = fakeFetch(() => openaiOk('{"bubbles":[]}'));
    const out = await createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal());
    expect(out).toEqual([]);
  });
});

describe("openai-compatible adapter: structured-output fallback", () => {
  it("AC5: on 400 to json_schema, retries the same provider with json_object and succeeds", async () => {
    const { fetchFn, calls } = fakeFetch((_c, i) => (i === 0 ? json({ error: "bad schema" }, 400) : openaiOk()));
    const out = await createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal());

    expect(out).toEqual(BUBBLES);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.body.response_format).toEqual(JSON_SCHEMA_FORMAT);
    expect(calls[1]!.url).toBe(calls[0]!.url);
    expect(calls[1]!.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(calls[1]!.body.response_format).toEqual({ type: "json_object" });
    expect(calls[1]!.body.messages).toEqual(calls[0]!.body.messages);
  });

  it("falls back json_schema -> json_object -> prompt (no response_format key) on successive 400s", async () => {
    const { fetchFn, calls } = fakeFetch((_c, i) => (i < 2 ? json({ error: "bad" }, 400) : openaiOk()));
    const out = await createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal());

    expect(out).toEqual(BUBBLES);
    expect(calls).toHaveLength(3);
    expect(calls[2]!.body).not.toHaveProperty("response_format");
    expect(calls[2]!.body.model).toBe("gpt-test");
  });

  it("gives client_error when the prompt mode also gets 400", async () => {
    const { fetchFn, calls } = fakeFetch(() => json({ error: "bad" }, 400));
    await expectAiError(createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal()), "client_error");
    expect(calls).toHaveLength(3);
  });

  it("with supportsJsonSchema: false starts at json_object, then prompt", async () => {
    const { fetchFn, calls } = fakeFetch((_c, i) => (i === 0 ? json({ error: "bad" }, 400) : openaiOk()));
    const out = await createOpenAIAdapter(openaiProvider({ supportsJsonSchema: false }), fetchFn).translate(
      INPUT,
      PROMPT,
      signal(),
    );
    expect(out).toEqual(BUBBLES);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.body.response_format).toEqual({ type: "json_object" });
    expect(calls[1]!.body).not.toHaveProperty("response_format");
  });

  it("with supportsJsonSchema: false gives client_error after two 400s", async () => {
    const { fetchFn, calls } = fakeFetch(() => json({ error: "bad" }, 400));
    await expectAiError(
      createOpenAIAdapter(openaiProvider({ supportsJsonSchema: false }), fetchFn).translate(INPUT, PROMPT, signal()),
      "client_error",
    );
    expect(calls).toHaveLength(2);
  });

  it("does not advance the mode on non-400 errors", async () => {
    const { fetchFn, calls } = fakeFetch(() => json({ error: "slow down" }, 429));
    await expectAiError(createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal()), "rate_limited");
    expect(calls).toHaveLength(1);
  });
});

describe("openai-compatible adapter: failure mapping", () => {
  it.each([
    [429, "rate_limited"],
    [500, "server_error"],
    [502, "server_error"],
    [503, "server_error"],
    [401, "client_error"],
    [403, "client_error"],
    [404, "client_error"],
  ] as const)("maps HTTP %i to %s", async (status, reason) => {
    const { fetchFn, calls } = fakeFetch(() => json({ error: "x" }, status));
    await expectAiError(createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal()), reason);
    expect(calls).toHaveLength(1);
  });

  it("maps a rejected fetch to network (edge case: network error)", async () => {
    const fetchFn: typeof fetch = async () => {
      throw new TypeError("connection refused");
    };
    await expectAiError(createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal()), "network");
  });

  it("AC7: maps an aborted fetch (slower than the signal) to timeout", async () => {
    const { fetchFn } = fakeFetch(hang);
    await expectAiError(
      createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, AbortSignal.timeout(30)),
      "timeout",
    );
  });

  it("maps missing content to invalid_response", async () => {
    const { fetchFn } = fakeFetch(() => json({ choices: [] }));
    await expectAiError(
      createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal()),
      "invalid_response",
    );
  });

  it("maps non-string content to invalid_response", async () => {
    const { fetchFn } = fakeFetch(() => openaiOk({ bubbles: [] }));
    await expectAiError(
      createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal()),
      "invalid_response",
    );
  });

  it("maps a 200 with a non-JSON body to invalid_response", async () => {
    const { fetchFn } = fakeFetch(() => text("<html>gateway</html>"));
    await expectAiError(
      createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal()),
      "invalid_response",
    );
  });

  it("maps content that is not valid bubble JSON to invalid_response", async () => {
    const { fetchFn } = fakeFetch(() => openaiOk("Sorry, I cannot help with that."));
    await expectAiError(
      createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal()),
      "invalid_response",
    );
  });

  it("maps a bbox out of 0..1 to invalid_response", async () => {
    const bad = JSON.stringify({ bubbles: [{ bbox: { x: 0, y: 0, w: 1.5, h: 0.1 }, source: "a", translation: "b" }] });
    const { fetchFn } = fakeFetch(() => openaiOk(bad));
    await expectAiError(
      createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal()),
      "invalid_response",
    );
  });
});

describe("openai-compatible adapter: key safety", () => {
  it("AC6: the key and the upstream body never appear in AiError.message or console output", async () => {
    const con = spyConsole();
    const { fetchFn } = fakeFetch(() => echoKeyError(401));
    const err = await expectAiError(
      createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal()),
      "client_error",
    );
    expectNoKeys(err.message);
    expectNoKeys(String(err.stack ?? ""));
    expect(err.message).not.toContain("UPSTREAM-BODY-MARKER");
    expectNoKeys(con.output());
  });

  it("AC6: the key never appears in console output on success", async () => {
    const con = spyConsole();
    const { fetchFn } = fakeFetch(() => openaiOk());
    await createOpenAIAdapter(openaiProvider(), fetchFn).translate(INPUT, PROMPT, signal());
    expectNoKeys(con.output());
  });
});
