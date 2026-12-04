const num = { type: "number" } as const;

export const BUBBLES_JSON_SCHEMA = {
  type: "object",
  properties: {
    bubbles: {
      type: "array",
      items: {
        type: "object",
        properties: {
          bbox: {
            type: "object",
            properties: { x: num, y: num, w: num, h: num },
            required: ["x", "y", "w", "h"],
            additionalProperties: false,
          },
          source: { type: "string" },
          translation: { type: "string" },
        },
        required: ["bbox", "source", "translation"],
        additionalProperties: false,
      },
    },
  },
  required: ["bubbles"],
  additionalProperties: false,
} as const;
