import type { Bubble } from "@tarjem/shared";
import { createCustomHttpAdapter } from "./adapters/custom-http";
import { createGeminiAdapter } from "./adapters/gemini";
import { createOpenAIAdapter } from "./adapters/openai";
import type { Adapter } from "./adapters/common";
import { DEFAULT_PROMPT_TEMPLATE, renderPrompt } from "./prompt";
import { AiError, type FailureReason, type ProviderConfig, type TranslateInput } from "./types";

export interface Attempt {
  providerId: string;
  reason: FailureReason;
}

export class NoProvidersError extends Error {
  constructor() {
    super("no enabled AI providers");
    this.name = "NoProvidersError";
  }
}

export class AllProvidersFailedError extends Error {
  attempts: Attempt[];
  constructor(attempts: Attempt[]) {
    super("all AI providers failed");
    this.name = "AllProvidersFailedError";
    this.attempts = attempts;
  }
}

function buildAdapter(p: ProviderConfig, fetchFn: typeof fetch): Adapter {
  switch (p.kind) {
    case "openai-compatible":
      return createOpenAIAdapter(p, fetchFn);
    case "gemini":
      return createGeminiAdapter(p, fetchFn);
    case "custom-http":
      return createCustomHttpAdapter(p, fetchFn);
  }
}

export async function runChain(
  providers: ProviderConfig[],
  input: TranslateInput,
  opts: { fetch: typeof fetch; promptTemplate?: string },
): Promise<{ bubbles: Bubble[]; providerId: string }> {
  const active = providers.filter((p) => p.enabled).sort((a, b) => a.priority - b.priority);
  if (active.length === 0) throw new NoProvidersError();
  const prompt = renderPrompt(opts.promptTemplate ?? DEFAULT_PROMPT_TEMPLATE, { src: input.src, tgt: input.tgt });
  const attempts: Attempt[] = [];
  for (const p of active) {
    try {
      const bubbles = await buildAdapter(p, opts.fetch).translate(input, prompt, AbortSignal.timeout(p.timeoutMs));
      return { bubbles, providerId: p.id };
    } catch (err) {
      attempts.push({ providerId: p.id, reason: err instanceof AiError ? err.reason : "network" });
    }
  }
  throw new AllProvidersFailedError(attempts);
}
