import { parseBubblesValue } from "../parse";
import { BUBBLES_JSON_SCHEMA } from "../schema";
import { AiError, type ProviderConfig } from "../types";
import { readResult, send, trimUrl, type Adapter } from "./common";

export function createCustomHttpAdapter(config: ProviderConfig, fetchFn: typeof fetch): Adapter {
  return {
    id: config.id,
    async translate(input, prompt, signal) {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (config.authHeader) headers[config.authHeader] = config.apiKey;
      else headers.authorization = `Bearer ${config.apiKey}`;
      const body = {
        model: config.model,
        prompt,
        tiles: input.tiles,
        src: input.src,
        tgt: input.tgt,
        schema: BUBBLES_JSON_SCHEMA,
      };
      const r = await readResult(await send(fetchFn, trimUrl(config.baseUrl), headers, body, signal), signal);
      if ("status" in r) throw new AiError("client_error", 400);
      return parseBubblesValue(r.json);
    },
  };
}
