import { describe, expect, it } from "vitest";
import { parseBubbles } from "../../src/ai/parse";
import { BUBBLES, BUBBLES_JSON, expectAiError } from "./helpers";

const sync = (text: string) => Promise.resolve().then(() => parseBubbles(text));

describe("parseBubbles", () => {
  it("parses raw JSON", () => {
    expect(parseBubbles(BUBBLES_JSON)).toEqual(BUBBLES);
  });

  it("parses JSON wrapped in a ```json fence (edge case: fenced JSON)", () => {
    expect(parseBubbles("```json\n" + BUBBLES_JSON + "\n```")).toEqual(BUBBLES);
  });

  it("parses JSON wrapped in a bare ``` fence", () => {
    expect(parseBubbles("```\n" + BUBBLES_JSON + "\n```")).toEqual(BUBBLES);
  });

  it("returns [] for { bubbles: [] } (edge case: page with no text)", () => {
    expect(parseBubbles('{ "bubbles": [] }')).toEqual([]);
  });

  it("throws invalid_response for empty text", async () => {
    await expectAiError(sync(""), "invalid_response");
  });

  it("throws invalid_response for invalid JSON", async () => {
    await expectAiError(sync("{ bubbles: [ nope"), "invalid_response");
  });

  it("throws invalid_response for the wrong shape", async () => {
    await expectAiError(sync(JSON.stringify(BUBBLES)), "invalid_response");
    await expectAiError(sync(JSON.stringify({ bubbles: [{ source: "a", translation: "b" }] })), "invalid_response");
  });

  it("throws invalid_response for a bbox value out of 0..1 (edge case)", async () => {
    const above = { bubbles: [{ bbox: { x: 1.2, y: 0, w: 0.1, h: 0.1 }, source: "a", translation: "b" }] };
    const below = { bubbles: [{ bbox: { x: 0, y: -0.1, w: 0.1, h: 0.1 }, source: "a", translation: "b" }] };
    await expectAiError(sync(JSON.stringify(above)), "invalid_response");
    await expectAiError(sync(JSON.stringify(below)), "invalid_response");
  });
});
