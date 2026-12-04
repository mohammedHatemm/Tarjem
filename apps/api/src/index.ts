import { Hono } from "hono";
import { TranslateRequest, type TranslateResponse } from "@tarjem/shared";
import { AllProvidersFailedError, NoProvidersError, runChain } from "./ai/chain";
import { ProvidersConfig } from "./ai/types";

const app = new Hono<{ Bindings: Env }>().basePath("/api");

app.get("/health", (c) => c.json({ ok: true, name: "tarjem" }));

app.post("/translate", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = TranslateRequest.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid_request", issues: parsed.error.issues }, 400);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(c.env.AI_PROVIDERS ?? "");
  } catch {
    return c.json({ error: "ai_not_configured" }, 503);
  }
  const providers = ProvidersConfig.safeParse(raw);
  if (!providers.success) return c.json({ error: "ai_not_configured" }, 503);

  const { src, tgt, tiles } = parsed.data;
  try {
    const { bubbles } = await runChain(providers.data, { src, tgt, tiles }, {
      fetch: (input, init) => globalThis.fetch(input, init),
      promptTemplate: c.env.PROMPT_TEMPLATE || undefined,
    });
    const out: TranslateResponse = { bubbles, cached: false };
    return c.json(out, 200);
  } catch (err) {
    if (err instanceof NoProvidersError) return c.json({ error: "ai_not_configured" }, 503);
    if (err instanceof AllProvidersFailedError) {
      return c.json(
        {
          error: "all_providers_failed",
          attempts: err.attempts.map((a) => ({ provider: a.providerId, reason: a.reason })),
        },
        502,
      );
    }
    return c.json({ error: "internal_error" }, 500);
  }
});

export default app;
