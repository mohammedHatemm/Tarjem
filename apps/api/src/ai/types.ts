import { z } from "zod";
import type { SourceLanguage, TargetLanguage } from "@tarjem/shared";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export const ProviderConfig = z.object({
  id: z.string().min(1),
  kind: z.enum(["openai-compatible", "gemini", "custom-http"]),
  baseUrl: z.url().refine((u) => {
    if (!URL.canParse(u)) return false;
    const { protocol, hostname } = new URL(u);
    return protocol === "https:" || (protocol === "http:" && LOCAL_HOSTS.has(hostname));
  }, "baseUrl must use https (http only for localhost)"),
  model: z.string().default(""),
  apiKey: z.string().min(1),
  priority: z.number().int().default(100),
  timeoutMs: z.number().int().positive().default(30000),
  supportsJsonSchema: z.boolean().default(true),
  enabled: z.boolean().default(true),
  authHeader: z
    .string()
    .regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/, "authHeader must be a valid HTTP header name")
    .refine((h) => h.toLowerCase() !== "content-type", "authHeader cannot be content-type")
    .optional(),
});
export type ProviderConfig = z.infer<typeof ProviderConfig>;

export const ProvidersConfig = z.array(ProviderConfig);

export interface TranslateInput {
  tiles: string[];
  src: SourceLanguage;
  tgt: TargetLanguage;
}

export type FailureReason =
  | "rate_limited"
  | "server_error"
  | "timeout"
  | "network"
  | "invalid_response"
  | "client_error"
  | "blocked";

export class AiError extends Error {
  reason: FailureReason;
  status?: number;
  constructor(reason: FailureReason, status?: number) {
    super(`ai provider failed: ${reason}${status ? ` (${status})` : ""}`);
    this.name = "AiError";
    this.reason = reason;
    if (status !== undefined) this.status = status;
  }
}
