import { describe, expect, it } from "vitest";
import { ProviderConfig, ProvidersConfig } from "../../src/ai/types";

const base = {
  id: "p1",
  kind: "openai-compatible",
  baseUrl: "https://api.example.test/v1",
  apiKey: "sk-placeholder",
};

describe("ProviderConfig", () => {
  it("fills the documented defaults", () => {
    const cfg = ProviderConfig.parse(base);
    expect(cfg.model).toBe("");
    expect(cfg.priority).toBe(100);
    expect(cfg.timeoutMs).toBe(30000);
    expect(cfg.supportsJsonSchema).toBe(true);
    expect(cfg.enabled).toBe(true);
    expect(cfg.authHeader).toBeUndefined();
  });

  it("accepts all three kinds", () => {
    for (const kind of ["openai-compatible", "gemini", "custom-http"]) {
      expect(ProviderConfig.safeParse({ ...base, kind }).success).toBe(true);
    }
  });

  it("rejects an unknown kind", () => {
    expect(ProviderConfig.safeParse({ ...base, kind: "anthropic" }).success).toBe(false);
  });

  it("rejects an empty id or an empty apiKey", () => {
    expect(ProviderConfig.safeParse({ ...base, id: "" }).success).toBe(false);
    expect(ProviderConfig.safeParse({ ...base, apiKey: "" }).success).toBe(false);
  });

  it("rejects a baseUrl that is not a URL", () => {
    expect(ProviderConfig.safeParse({ ...base, baseUrl: "not a url" }).success).toBe(false);
  });

  it("rejects a non-positive or non-integer timeoutMs and a non-integer priority", () => {
    expect(ProviderConfig.safeParse({ ...base, timeoutMs: 0 }).success).toBe(false);
    expect(ProviderConfig.safeParse({ ...base, timeoutMs: -5 }).success).toBe(false);
    expect(ProviderConfig.safeParse({ ...base, timeoutMs: 1.5 }).success).toBe(false);
    expect(ProviderConfig.safeParse({ ...base, priority: 1.5 }).success).toBe(false);
  });

  it("ProvidersConfig is an array of ProviderConfig", () => {
    expect(ProvidersConfig.safeParse([base, { ...base, id: "p2" }]).success).toBe(true);
    expect(ProvidersConfig.safeParse([base, { ...base, apiKey: undefined }]).success).toBe(false);
    expect(ProvidersConfig.safeParse(base).success).toBe(false);
  });
});
