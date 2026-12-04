import { AiError, type ProviderConfig } from "../types";

export interface Adapter {
  id: string;
  translate(
    input: import("../types").TranslateInput,
    prompt: string,
    signal: AbortSignal,
  ): Promise<import("@tarjem/shared").Bubble[]>;
}

export const trimUrl = (u: string) => u.replace(/\/+$/, "");

export async function send(
  fetchFn: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
): Promise<Response> {
  try {
    return await fetchFn(url, { method: "POST", headers, body: JSON.stringify(body), signal, redirect: "manual" });
  } catch {
    throw new AiError(signal.aborted ? "timeout" : "network");
  }
}

/** Returns the parsed JSON body of a 2xx response, or the status for a 400, otherwise throws. */
export async function readResult(
  res: Response,
  signal: AbortSignal,
): Promise<{ status: 400 } | { json: unknown }> {
  if (res.status < 200 || res.status >= 300) {
    await res.body?.cancel().catch(() => undefined);
    if (res.status === 400) return { status: 400 };
    if (res.status === 429) throw new AiError("rate_limited", 429);
    if (res.status >= 500) throw new AiError("server_error", res.status);
    throw new AiError("client_error", res.status);
  }
  try {
    return { json: await res.json() };
  } catch {
    throw new AiError(signal.aborted ? "timeout" : "invalid_response");
  }
}

export type Mode = "json_schema" | "json_object" | "prompt";
export const modesFor = (c: ProviderConfig): Mode[] =>
  c.supportsJsonSchema ? ["json_schema", "json_object", "prompt"] : ["json_object", "prompt"];

export async function tryModes(
  c: ProviderConfig,
  attempt: (mode: Mode) => Promise<{ status: 400 } | { json: unknown }>,
): Promise<unknown> {
  for (const mode of modesFor(c)) {
    const r = await attempt(mode);
    if ("json" in r) return r.json;
  }
  throw new AiError("client_error", 400);
}
