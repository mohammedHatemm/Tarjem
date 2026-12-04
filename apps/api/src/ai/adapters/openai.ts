import { parseBubbles } from "../parse";
import { BUBBLES_JSON_SCHEMA } from "../schema";
import { AiError, type ProviderConfig } from "../types";
import { readResult, send, trimUrl, tryModes, type Adapter, type Mode } from "./common";

function responseFormat(mode: Mode): Record<string, unknown> {
  if (mode === "json_schema") {
    return {
      response_format: {
        type: "json_schema",
        json_schema: { name: "bubbles", strict: true, schema: BUBBLES_JSON_SCHEMA },
      },
    };
  }
  if (mode === "json_object") return { response_format: { type: "json_object" } };
  return {};
}

export function createOpenAIAdapter(config: ProviderConfig, fetchFn: typeof fetch): Adapter {
  const url = `${trimUrl(config.baseUrl)}/chat/completions`;
  return {
    id: config.id,
    async translate(input, prompt, signal) {
      const headers = { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" };
      const messages = [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            ...input.tiles.map((t) => ({ type: "image_url", image_url: { url: t } })),
          ],
        },
      ];
      const json = await tryModes(config, async (mode) =>
        readResult(await send(fetchFn, url, headers, { model: config.model, messages, ...responseFormat(mode) }, signal), signal),
      );
      const content = (json as { choices?: { message?: { content?: unknown } }[] } | null)?.choices?.[0]?.message
        ?.content;
      if (typeof content !== "string") throw new AiError("invalid_response");
      return parseBubbles(content);
    },
  };
}
