import { parseBubbles } from "../parse";
import { BUBBLES_JSON_SCHEMA } from "../schema";
import { AiError, type ProviderConfig } from "../types";
import { readResult, send, trimUrl, tryModes, type Adapter, type Mode } from "./common";

const DATA_URI = /^data:(image\/[^;]+);base64,(.+)$/;

function toInlineData(tile: string) {
  const m = DATA_URI.exec(tile);
  if (!m) throw new AiError("client_error");
  return { inlineData: { mimeType: m[1]!, data: m[2]! } };
}

function generationConfig(mode: Mode): Record<string, unknown> {
  if (mode === "json_schema") {
    return { generationConfig: { responseMimeType: "application/json", responseJsonSchema: BUBBLES_JSON_SCHEMA } };
  }
  if (mode === "json_object") return { generationConfig: { responseMimeType: "application/json" } };
  return {};
}

interface GeminiResponse {
  promptFeedback?: { blockReason?: unknown };
  candidates?: { finishReason?: unknown; content?: { parts?: { text?: unknown }[] } }[];
}

export function createGeminiAdapter(config: ProviderConfig, fetchFn: typeof fetch): Adapter {
  const url = `${trimUrl(config.baseUrl)}/models/${config.model}:generateContent`;
  return {
    id: config.id,
    async translate(input, prompt, signal) {
      const parts = [{ text: prompt }, ...input.tiles.map(toInlineData)];
      const headers = { "x-goog-api-key": config.apiKey, "content-type": "application/json" };
      const json = (await tryModes(config, async (mode) =>
        readResult(
          await send(fetchFn, url, headers, { contents: [{ role: "user", parts }], ...generationConfig(mode) }, signal),
          signal,
        ),
      )) as GeminiResponse | null;

      if (json?.promptFeedback?.blockReason) throw new AiError("blocked");
      const cand = json?.candidates?.[0];
      if (!cand) throw new AiError("blocked");
      if (cand.finishReason !== undefined && cand.finishReason !== null && cand.finishReason !== "STOP") {
        throw new AiError("blocked");
      }
      const text = (cand.content?.parts ?? [])
        .map((p) => (typeof p?.text === "string" ? p.text : ""))
        .join("");
      if (!text) throw new AiError("invalid_response");
      return parseBubbles(text);
    },
  };
}
