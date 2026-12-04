import { afterEach, describe, expect, it, vi } from "vitest";
import { createCustomHttpAdapter } from "../../src/ai/adapters/custom-http";
import { BUBBLES_JSON_SCHEMA } from "../../src/ai/schema";
import {
  BUBBLES,
  INPUT,
  KEY,
  PROMPT,
  customOk,
  customProvider,
  echoKeyError,
  expectAiError,
  expectNoKeys,
  fakeFetch,
  hang,
  json,
  spyConsole,
  text,
} from "./helpers";

const signal = () => AbortSignal.timeout(5000);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("custom-http adapter: request", () => {
  it("exposes the provider id", () => {
    const { fetchFn } = fakeFetch(() => customOk());
    expect(createCustomHttpAdapter(customProvider({ id: "self-hosted" }), fetchFn).id).toBe("self-hosted");
  });

  it("POSTs exactly {baseUrl} with bearer auth and the canonical body", async () => {
    const { fetchFn, calls } = fakeFetch(() => customOk());
    await createCustomHttpAdapter(customProvider(), fetchFn).translate(INPUT, PROMPT, signal());

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.method).toBe("POST");
    expect(call.url).toBe("https://llm.internal.test/translate");
    expect(call.headers.get("authorization")).toBe(`Bearer ${KEY}`);
    expect(call.headers.get("content-type")).toMatch(/^application\/json/);
    expect(call.body).toEqual({
      model: "local-model",
      prompt: PROMPT,
      tiles: INPUT.tiles,
      src: "ko",
      tgt: "ar",
      schema: BUBBLES_JSON_SCHEMA,
    });
  });

  it("ignores a trailing slash on baseUrl (edge case)", async () => {
    const { fetchFn, calls } = fakeFetch(() => customOk());
    await createCustomHttpAdapter(customProvider({ baseUrl: "https://llm.internal.test/translate/" }), fetchFn).translate(
      INPUT,
      PROMPT,
      signal(),
    );
    expect(calls[0]!.url).toBe("https://llm.internal.test/translate");
  });

  it("sends the raw key in authHeader when it is set, and no bearer authorization", async () => {
    const { fetchFn, calls } = fakeFetch(() => customOk());
    await createCustomHttpAdapter(customProvider({ authHeader: "x-api-key" }), fetchFn).translate(
      INPUT,
      PROMPT,
      signal(),
    );
    expect(calls[0]!.headers.get("x-api-key")).toBe(KEY);
    expect(calls[0]!.headers.get("authorization")).toBeNull();
  });
});

describe("custom-http adapter: responses", () => {
  it("returns the bubbles from a { bubbles } response", async () => {
    const { fetchFn } = fakeFetch(() => customOk());
    expect(await createCustomHttpAdapter(customProvider(), fetchFn).translate(INPUT, PROMPT, signal())).toEqual(BUBBLES);
  });

  it("returns [] for { bubbles: [] }", async () => {
    const { fetchFn } = fakeFetch(() => customOk({ bubbles: [] }));
    expect(await createCustomHttpAdapter(customProvider(), fetchFn).translate(INPUT, PROMPT, signal())).toEqual([]);
  });

  it("maps a wrong shape to invalid_response", async () => {
    const { fetchFn } = fakeFetch(() => customOk({ result: BUBBLES }));
    await expectAiError(
      createCustomHttpAdapter(customProvider(), fetchFn).translate(INPUT, PROMPT, signal()),
      "invalid_response",
    );
  });

  it("maps a bbox out of 0..1 to invalid_response", async () => {
    const { fetchFn } = fakeFetch(() =>
      customOk({ bubbles: [{ bbox: { x: 2, y: 0, w: 0.1, h: 0.1 }, source: "a", translation: "b" }] }),
    );
    await expectAiError(
      createCustomHttpAdapter(customProvider(), fetchFn).translate(INPUT, PROMPT, signal()),
      "invalid_response",
    );
  });

  it("maps a non-JSON body to invalid_response", async () => {
    const { fetchFn } = fakeFetch(() => text("ok"));
    await expectAiError(
      createCustomHttpAdapter(customProvider(), fetchFn).translate(INPUT, PROMPT, signal()),
      "invalid_response",
    );
  });

  it("maps 400 to client_error with no mode fallback", async () => {
    const { fetchFn, calls } = fakeFetch(() => json({ error: "bad" }, 400));
    await expectAiError(
      createCustomHttpAdapter(customProvider(), fetchFn).translate(INPUT, PROMPT, signal()),
      "client_error",
    );
    expect(calls).toHaveLength(1);
  });

  it.each([
    [429, "rate_limited"],
    [500, "server_error"],
    [504, "server_error"],
    [401, "client_error"],
    [403, "client_error"],
    [404, "client_error"],
  ] as const)("maps HTTP %i to %s", async (status, reason) => {
    const { fetchFn } = fakeFetch(() => json({ error: "x" }, status));
    await expectAiError(createCustomHttpAdapter(customProvider(), fetchFn).translate(INPUT, PROMPT, signal()), reason);
  });

  it("maps a rejected fetch to network", async () => {
    const fetchFn: typeof fetch = async () => {
      throw new TypeError("socket hang up");
    };
    await expectAiError(createCustomHttpAdapter(customProvider(), fetchFn).translate(INPUT, PROMPT, signal()), "network");
  });

  it("AC7: maps an aborted fetch to timeout", async () => {
    const { fetchFn } = fakeFetch(hang);
    await expectAiError(
      createCustomHttpAdapter(customProvider(), fetchFn).translate(INPUT, PROMPT, AbortSignal.timeout(30)),
      "timeout",
    );
  });

  it("AC6: the key and upstream body never appear in AiError.message or console output", async () => {
    const con = spyConsole();
    const { fetchFn } = fakeFetch(() => echoKeyError(401));
    const err = await expectAiError(
      createCustomHttpAdapter(customProvider({ authHeader: "x-api-key" }), fetchFn).translate(INPUT, PROMPT, signal()),
      "client_error",
    );
    expectNoKeys(err.message);
    expect(err.message).not.toContain("UPSTREAM-BODY-MARKER");
    expectNoKeys(con.output());
  });
});
