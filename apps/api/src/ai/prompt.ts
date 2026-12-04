export const DEFAULT_PROMPT_TEMPLATE = `You are given consecutive tiles of one manga/manhwa/webtoon page. Find every speech bubble and text box containing {{src}} text and translate it into {{tgt}}.
Return only JSON of the form {"bubbles":[{"bbox":{"x":0,"y":0,"w":0,"h":0},"source":"original text","translation":"translated text"}]}.
bbox values are fractions from 0 to 1 of the full page (x, y = top-left corner; w, h = size). Keep reading order. If there is no text, return {"bubbles":[]}.`;

export function renderPrompt(template: string, vars: { src: string; tgt: string }): string {
  return template.replaceAll("{{src}}", vars.src).replaceAll("{{tgt}}", vars.tgt);
}
