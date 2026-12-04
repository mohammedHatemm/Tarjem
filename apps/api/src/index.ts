import { Hono } from "hono";
import { TranslateRequest } from "@tarjem/shared";

const app = new Hono<{ Bindings: Env }>().basePath("/api");

app.get("/health", (c) => c.json({ ok: true, name: "tarjem" }));

app.post("/translate", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = TranslateRequest.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: "invalid_request", issues: parsed.error.issues }, 400);
  }
  // The AI provider chain is the next step (spike + prototype).
  return c.json({ error: "not_implemented" }, 501);
});

export default app;
