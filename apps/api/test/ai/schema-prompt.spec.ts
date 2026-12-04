import { describe, expect, it } from "vitest";
import { DEFAULT_PROMPT_TEMPLATE, renderPrompt } from "../../src/ai/prompt";
import { BUBBLES_JSON_SCHEMA } from "../../src/ai/schema";

type Node = Record<string, unknown>;

function collectObjects(node: unknown, out: Node[] = []): Node[] {
  if (node && typeof node === "object") {
    if (!Array.isArray(node) && (node as Node).type === "object") out.push(node as Node);
    for (const v of Object.values(node as Node)) collectObjects(v, out);
  }
  return out;
}

describe("BUBBLES_JSON_SCHEMA", () => {
  it("describes { bubbles: [{ bbox: {x,y,w,h}, source, translation }] }", () => {
    const s = BUBBLES_JSON_SCHEMA as unknown as {
      type: string;
      properties: {
        bubbles: {
          type: string;
          items: {
            type: string;
            properties: {
              bbox: { type: string; properties: Record<string, { type: string }> };
              source: { type: string };
              translation: { type: string };
            };
          };
        };
      };
    };
    expect(s.type).toBe("object");
    expect(s.properties.bubbles.type).toBe("array");
    const item = s.properties.bubbles.items;
    expect(item.type).toBe("object");
    expect(item.properties.source.type).toBe("string");
    expect(item.properties.translation.type).toBe("string");
    expect(item.properties.bbox.type).toBe("object");
    for (const k of ["x", "y", "w", "h"]) {
      expect(item.properties.bbox.properties[k]?.type).toBe("number");
    }
  });

  it("sets additionalProperties: false and lists every property in required on every object", () => {
    const objects = collectObjects(BUBBLES_JSON_SCHEMA);
    expect(objects.length).toBe(3); // root, bubble, bbox
    for (const obj of objects) {
      expect(obj.additionalProperties).toBe(false);
      const keys = Object.keys(obj.properties as Node).sort();
      expect([...(obj.required as string[])].sort()).toEqual(keys);
    }
  });

  it("is a plain JSON-serializable object", () => {
    expect(JSON.parse(JSON.stringify(BUBBLES_JSON_SCHEMA))).toEqual(BUBBLES_JSON_SCHEMA);
  });
});

describe("prompt", () => {
  it("DEFAULT_PROMPT_TEMPLATE mentions JSON and has {{src}} and {{tgt}} placeholders", () => {
    expect(DEFAULT_PROMPT_TEMPLATE).toContain("JSON");
    expect(DEFAULT_PROMPT_TEMPLATE).toContain("{{src}}");
    expect(DEFAULT_PROMPT_TEMPLATE).toContain("{{tgt}}");
  });

  it("renderPrompt replaces every {{src}} and {{tgt}} occurrence", () => {
    const out = renderPrompt("{{src}} -> {{tgt}}; again {{src}} and {{tgt}}", { src: "ja", tgt: "en" });
    expect(out).toBe("ja -> en; again ja and en");
  });

  it("renderPrompt leaves no placeholders in the default template", () => {
    const out = renderPrompt(DEFAULT_PROMPT_TEMPLATE, { src: "ko", tgt: "ar" });
    expect(out).not.toContain("{{src}}");
    expect(out).not.toContain("{{tgt}}");
    expect(out).toContain("ko");
    expect(out).toContain("ar");
  });
});
