import type { Bubble } from "@tarjem/shared";
import { expect, vi } from "vitest";
import { AiError, ProviderConfig, type FailureReason, type TranslateInput } from "../../src/ai/types";

/** Distinctive fake keys. They are not real secrets; tests assert they never leak. */
export const KEY = "sk-SECRET-KEY-123";
export const KEY_B = "sk-SECRET-KEY-456";
export const KEY_C = "sk-SECRET-KEY-789";
export const ALL_KEYS = [KEY, KEY_B, KEY_C];

export const TILE = "data:image/webp;base64,AAAA";
export const TILE_2 = "data:image/png;base64,BBBB";

export const INPUT: TranslateInput = { tiles: [TILE, TILE_2], src: "ko", tgt: "ar" };
export const PROMPT = "Return JSON bubbles from ko to ar.";

export const BUBBLES: Bubble[] = [
  { bbox: { x: 0.1, y: 0.2, w: 0.3, h: 0.1 }, source: "안녕", translation: "مرحبا" },
  { bbox: { x: 0, y: 0.5, w: 1, h: 0.25 }, source: "뭐?", translation: "ماذا؟" },
];
export const BUBBLES_JSON = JSON.stringify({ bubbles: BUBBLES });

export function provider(input: Record<string, unknown>): ProviderConfig {
  return ProviderConfig.parse(input);
}

export function openaiProvider(overrides: Record<string, unknown> = {}): ProviderConfig {
  return provider({
    id: "oa",
    kind: "openai-compatible",
    baseUrl: "https://api.openai.test/v1",
    model: "gpt-test",
    apiKey: KEY,
    ...overrides,
  });
}

export function geminiProvider(overrides: Record<string, unknown> = {}): ProviderConfig {
  return provider({
    id: "gem",
    kind: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-test",
    apiKey: KEY,
    ...overrides,
  });
}

export function customProvider(overrides: Record<string, unknown> = {}): ProviderConfig {
  return provider({
    id: "custom",
    kind: "custom-http",
    baseUrl: "https://llm.internal.test/translate",
    model: "local-model",
    apiKey: KEY,
    ...overrides,
  });
}

export interface Call {
  url: string;
  method: string;
  headers: Headers;
  bodyText: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  signal: AbortSignal | null;
}

export type Handler = (call: Call, index: number) => Response | Promise<Response>;

/** A fake fetch that records every request and answers through `handler`. */
export function fakeFetch(handler: Handler): { fetchFn: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
    const req = new Request(input, init);
    const bodyText = await req.text();
    let body: unknown;
    try {
      body = JSON.parse(bodyText);
    } catch {
      body = undefined;
    }
    const call: Call = { url: req.url, method: req.method, headers: req.headers, bodyText, body, signal };
    calls.push(call);
    return handler(call, calls.length - 1);
  };
  return { fetchFn, calls };
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

export function text(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "content-type": "text/plain" } });
}

/** Never settles until the request's signal aborts, then rejects with the signal's reason. */
export function hang(call: Call): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    const signal = call.signal;
    // Safety net: if no signal was passed the test must fail, not hang forever.
    const guard = setTimeout(() => reject(new Error("fake fetch: no abort signal fired")), 2000);
    if (!signal) return;
    const onAbort = () => {
      clearTimeout(guard);
      reject(signal.reason);
    };
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function openaiOk(content: unknown = BUBBLES_JSON): Response {
  return json({
    id: "chatcmpl-1",
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
  });
}

export function geminiOk(textValue: string = BUBBLES_JSON, finishReason: string | undefined = "STOP"): Response {
  return json({
    candidates: [
      {
        content: { role: "model", parts: [{ text: textValue }] },
        ...(finishReason === undefined ? {} : { finishReason }),
      },
    ],
  });
}

export function customOk(body: unknown = { bubbles: BUBBLES }): Response {
  return json(body);
}

/** Upstream error body that echoes the key, as some providers do on 401. */
export function echoKeyError(status: number, key: string = KEY): Response {
  return json({ error: { message: `Incorrect API key provided: ${key}. UPSTREAM-BODY-MARKER` } }, status);
}

export async function rejection(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (err) {
    return err;
  }
  throw new Error("expected the promise to reject, but it resolved");
}

export async function expectAiError(p: Promise<unknown>, reason: FailureReason): Promise<AiError> {
  const err = await rejection(p);
  expect(err).toBeInstanceOf(AiError);
  expect((err as AiError).reason).toBe(reason);
  return err as AiError;
}

function stringify(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack ?? ""}`;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** Spies on every console method and returns everything logged as one string. */
export function spyConsole(): { output: () => string } {
  const methods = ["log", "info", "warn", "error", "debug", "trace"] as const;
  const spies = methods.map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
  return {
    output: () =>
      spies
        .flatMap((s) => s.mock.calls)
        .map((args) => args.map(stringify).join(" "))
        .join("\n"),
  };
}

export function expectNoKeys(haystack: string, keys: string[] = ALL_KEYS): void {
  for (const k of keys) expect(haystack).not.toContain(k);
}
