import { afterEach, describe, expect, it, vi } from "vitest";
import { AllProvidersFailedError, NoProvidersError, runChain } from "../../src/ai/chain";
import { DEFAULT_PROMPT_TEMPLATE, renderPrompt } from "../../src/ai/prompt";
import {
  BUBBLES,
  INPUT,
  KEY,
  KEY_B,
  KEY_C,
  customOk,
  customProvider,
  echoKeyError,
  expectNoKeys,
  fakeFetch,
  geminiOk,
  geminiProvider,
  hang,
  json,
  openaiOk,
  openaiProvider,
  rejection,
  spyConsole,
  type Call,
} from "./helpers";

type Responder = (call: Call) => Response | Promise<Response>;

/** One fake fetch that answers per host, so each provider can behave differently. */
function routed(byHost: Record<string, Responder>) {
  return fakeFetch((call) => {
    const host = new URL(call.url).host;
    const r = byHost[host];
    if (!r) throw new Error(`unexpected host ${host}`);
    return r(call);
  });
}

const hosts = (calls: Call[]) => calls.map((c) => new URL(c.url).host);

const A = (o: Record<string, unknown> = {}) =>
  openaiProvider({ id: "A", baseUrl: "https://a.test/v1", apiKey: KEY, priority: 1, ...o });
const B = (o: Record<string, unknown> = {}) =>
  openaiProvider({ id: "B", baseUrl: "https://b.test/v1", apiKey: KEY_B, priority: 2, ...o });
const C = (o: Record<string, unknown> = {}) =>
  customProvider({ id: "C", baseUrl: "https://c.test/run", apiKey: KEY_C, priority: 3, ...o });
const G = (o: Record<string, unknown> = {}) =>
  geminiProvider({ id: "G", baseUrl: "https://g.test/v1beta", apiKey: KEY, priority: 1, ...o });

async function expectAllFailed(p: Promise<unknown>): Promise<AllProvidersFailedError> {
  const err = await rejection(p);
  expect(err).toBeInstanceOf(AllProvidersFailedError);
  return err as AllProvidersFailedError;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runChain", () => {
  it("returns the first provider's bubbles and its id on success", async () => {
    const { fetchFn, calls } = routed({ "a.test": () => openaiOk(), "b.test": () => openaiOk() });
    const out = await runChain([A(), B()], INPUT, { fetch: fetchFn });
    expect(out).toEqual({ bubbles: BUBBLES, providerId: "A" });
    expect(hosts(calls)).toEqual(["a.test"]);
  });

  it("AC2: A (priority 1) returns 429, B (priority 2) succeeds; A is called first even if listed second", async () => {
    const { fetchFn, calls } = routed({
      "a.test": () => json({ error: "rate" }, 429),
      "b.test": () => openaiOk(),
    });
    const out = await runChain([B(), A()], INPUT, { fetch: fetchFn });
    expect(out.providerId).toBe("B");
    expect(out.bubbles).toEqual(BUBBLES);
    expect(hosts(calls)).toEqual(["a.test", "b.test"]);
  });

  it("AC3: A returns 200 with invalid JSON, the chain falls back to B", async () => {
    const { fetchFn, calls } = routed({
      "a.test": () => openaiOk("this is not json"),
      "b.test": () => openaiOk(),
    });
    const out = await runChain([A(), B()], INPUT, { fetch: fetchFn });
    expect(out.providerId).toBe("B");
    expect(hosts(calls)).toEqual(["a.test", "b.test"]);
  });

  it("edge case: bbox out of 0..1 from A is invalid_response and falls back to B", async () => {
    const bad = JSON.stringify({ bubbles: [{ bbox: { x: 0, y: 0, w: 1.01, h: 0.1 }, source: "a", translation: "b" }] });
    const { fetchFn } = routed({ "a.test": () => openaiOk(bad), "b.test": () => openaiOk() });
    const out = await runChain([A(), B()], INPUT, { fetch: fetchFn });
    expect(out.providerId).toBe("B");
  });

  it("edge case: 401 or 403 from A (bad key) is client_error and falls back to B", async () => {
    for (const status of [401, 403]) {
      const { fetchFn, calls } = routed({ "a.test": () => echoKeyError(status), "b.test": () => openaiOk() });
      const out = await runChain([A(), B()], INPUT, { fetch: fetchFn });
      expect(out.providerId).toBe("B");
      expect(hosts(calls)).toEqual(["a.test", "b.test"]);
    }
  });

  it("edge case: a network error from A falls back to B", async () => {
    const { fetchFn } = routed({
      "a.test": () => {
        throw new TypeError("connection reset");
      },
      "b.test": () => openaiOk(),
    });
    const out = await runChain([A(), B()], INPUT, { fetch: fetchFn });
    expect(out.providerId).toBe("B");
  });

  it("AC7: a provider slower than its timeoutMs fails with timeout and the chain moves on", async () => {
    const { fetchFn, calls } = routed({ "a.test": hang, "b.test": () => openaiOk() });
    const started = Date.now();
    const out = await runChain([A({ timeoutMs: 30 }), B()], INPUT, { fetch: fetchFn });
    expect(out.providerId).toBe("B");
    expect(hosts(calls)).toEqual(["a.test", "b.test"]);
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it("AC7: the timeout is recorded with reason timeout", async () => {
    const { fetchFn } = routed({ "a.test": hang });
    const err = await expectAllFailed(runChain([A({ timeoutMs: 30 })], INPUT, { fetch: fetchFn }));
    expect(err.attempts).toEqual([{ providerId: "A", reason: "timeout" }]);
  });

  it("AC9: a disabled provider is never called", async () => {
    const { fetchFn, calls } = routed({ "a.test": () => openaiOk(), "b.test": () => openaiOk() });
    const out = await runChain([A({ enabled: false }), B()], INPUT, { fetch: fetchFn });
    expect(out.providerId).toBe("B");
    expect(hosts(calls)).toEqual(["b.test"]);
  });

  it("AC10: a Gemini promptFeedback.blockReason is recorded as blocked and the chain falls back", async () => {
    const { fetchFn, calls } = routed({
      "g.test": () => json({ promptFeedback: { blockReason: "PROHIBITED_CONTENT" } }),
      "b.test": () => openaiOk(),
    });
    const out = await runChain([G(), B()], INPUT, { fetch: fetchFn });
    expect(out.providerId).toBe("B");
    expect(hosts(calls)).toEqual(["g.test", "b.test"]);

    const only = routed({ "g.test": () => json({ promptFeedback: { blockReason: "SAFETY" } }) });
    const err = await expectAllFailed(runChain([G()], INPUT, { fetch: only.fetchFn }));
    expect(err.attempts).toEqual([{ providerId: "G", reason: "blocked" }]);
  });

  it("edge case: Gemini finishReason SAFETY falls back with reason blocked", async () => {
    const { fetchFn } = routed({ "g.test": () => geminiOk(undefined, "SAFETY") });
    const err = await expectAllFailed(runChain([G()], INPUT, { fetch: fetchFn }));
    expect(err.attempts).toEqual([{ providerId: "G", reason: "blocked" }]);
  });

  it("edge case: ties in priority keep array order", async () => {
    const { fetchFn, calls } = routed({
      "a.test": () => json({ error: "x" }, 500),
      "b.test": () => json({ error: "x" }, 500),
      "c.test": () => json({ error: "x" }, 500),
    });
    const err = await expectAllFailed(
      runChain([C({ priority: 5 }), A({ priority: 5 }), B({ priority: 5 })], INPUT, { fetch: fetchFn }),
    );
    expect(hosts(calls)).toEqual(["c.test", "a.test", "b.test"]);
    expect(err.attempts.map((a: { providerId: string }) => a.providerId)).toEqual(["C", "A", "B"]);
  });

  it("uses the default priority (100) when not set, after lower priorities", async () => {
    const { fetchFn, calls } = routed({
      "a.test": () => json({ error: "x" }, 500),
      "b.test": () => json({ error: "x" }, 500),
    });
    const noPriority = openaiProvider({ id: "A", baseUrl: "https://a.test/v1", apiKey: KEY });
    await expectAllFailed(runChain([noPriority, B({ priority: 50 })], INPUT, { fetch: fetchFn }));
    expect(hosts(calls)).toEqual(["b.test", "a.test"]);
  });

  it("AC4: when every provider fails, throws AllProvidersFailedError with one attempt per provider in order", async () => {
    const { fetchFn } = routed({
      "a.test": () => json({ error: "x" }, 429),
      "b.test": () => json({ error: "x" }, 503),
      "c.test": () => echoKeyError(401, KEY_C),
    });
    const err = await expectAllFailed(runChain([C(), B(), A()], INPUT, { fetch: fetchFn }));
    expect(err.attempts).toEqual([
      { providerId: "A", reason: "rate_limited" },
      { providerId: "B", reason: "server_error" },
      { providerId: "C", reason: "client_error" },
    ]);
  });

  it("throws NoProvidersError when every provider is disabled, without calling fetch", async () => {
    const { fetchFn, calls } = routed({ "a.test": () => openaiOk(), "b.test": () => openaiOk() });
    const err = await rejection(runChain([A({ enabled: false }), B({ enabled: false })], INPUT, { fetch: fetchFn }));
    expect(err).toBeInstanceOf(NoProvidersError);
    expect(calls).toHaveLength(0);
  });

  it("throws NoProvidersError for an empty provider list", async () => {
    const { fetchFn } = routed({});
    expect(await rejection(runChain([], INPUT, { fetch: fetchFn }))).toBeInstanceOf(NoProvidersError);
  });

  it("builds the adapter by kind for each provider", async () => {
    const { fetchFn, calls } = routed({
      "g.test": () => json({ error: "x" }, 500),
      "b.test": () => json({ error: "x" }, 500),
      "c.test": () => customOk(),
    });
    const out = await runChain([G({ priority: 1 }), B({ priority: 2 }), C({ priority: 3 })], INPUT, {
      fetch: fetchFn,
    });
    expect(out).toEqual({ bubbles: BUBBLES, providerId: "C" });
    expect(calls.map((c) => c.url)).toEqual([
      "https://g.test/v1beta/models/gemini-test:generateContent",
      "https://b.test/v1/chat/completions",
      "https://c.test/run",
    ]);
  });

  it("renders the default prompt template when none is given", async () => {
    const { fetchFn, calls } = routed({ "c.test": () => customOk() });
    await runChain([C()], INPUT, { fetch: fetchFn });
    expect(calls[0]!.body.prompt).toBe(renderPrompt(DEFAULT_PROMPT_TEMPLATE, { src: "ko", tgt: "ar" }));
  });

  it("renders opts.promptTemplate when given", async () => {
    const { fetchFn, calls } = routed({ "c.test": () => customOk() });
    await runChain([C()], INPUT, { fetch: fetchFn, promptTemplate: "From {{src}} to {{tgt}}, JSON only. {{tgt}}!" });
    expect(calls[0]!.body.prompt).toBe("From ko to ar, JSON only. ar!");
  });

  it("AC6: no key appears in the failure error, its attempts, or console output", async () => {
    const con = spyConsole();
    const { fetchFn } = routed({
      "a.test": () => echoKeyError(401, KEY),
      "b.test": () => echoKeyError(403, KEY_B),
      "c.test": () => echoKeyError(500, KEY_C),
    });
    const err = await expectAllFailed(runChain([A(), B(), C()], INPUT, { fetch: fetchFn }));
    expectNoKeys(err.message);
    expectNoKeys(JSON.stringify(err.attempts));
    expect(err.message).not.toContain("UPSTREAM-BODY-MARKER");
    expectNoKeys(con.output());
  });
});
