import { Hono } from "hono";
import { TranslateRequest, type TranslateResponse } from "@tarjem/shared";
import { AllProvidersFailedError, NoProvidersError, runChain } from "./ai/chain";
import { ProvidersConfig } from "./ai/types";
import { contentHash, getCached, putCached } from "./cache";

const app = new Hono<{ Bindings: Env }>().basePath("/api");

app.get("/health", (c) => c.json({ ok: true, name: "tarjem" }));

app.post("/translate", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = TranslateRequest.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid_request", issues: parsed.error.issues }, 400);
  }
  const { src, tgt, tiles } = parsed.data;
  const db = (c.env as { DB?: D1Database }).DB;
  let hash: string | undefined;
  if (db) {
    try {
      hash = await contentHash(tiles);
      const hit = await getCached(db, { hash, src, tgt });
      if (hit) {
        const out: TranslateResponse = { bubbles: hit, cached: true };
        return c.json(out, 200);
      }
    } catch {
      console.error("cache read failed");
    }
  }
  let raw: unknown;
  try {
    raw = JSON.parse(c.env.AI_PROVIDERS ?? "");
  } catch {
    return c.json({ error: "ai_not_configured" }, 503);
  }
  const providers = ProvidersConfig.safeParse(raw);
  if (!providers.success) return c.json({ error: "ai_not_configured" }, 503);

  try {
    const { bubbles, providerId } = await runChain(providers.data, { src, tgt, tiles }, {
      fetch: (input, init) => globalThis.fetch(input, init),
      promptTemplate: c.env.PROMPT_TEMPLATE || undefined,
    });
    if (db && hash) {
      try {
        await putCached(db, { hash, src, tgt, bubbles, providerId });
      } catch {
        console.error("cache write failed");
      }
    }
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
