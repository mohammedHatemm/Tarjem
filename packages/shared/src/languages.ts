import { z } from "zod";

/** Languages enabled at launch. The admin can enable more later (stored in settings). */
export const SOURCE_LANGUAGES = ["ko", "ja", "zh", "en"] as const;
export const TARGET_LANGUAGES = ["ar", "en"] as const;

export const SourceLanguage = z.enum(SOURCE_LANGUAGES);
export const TargetLanguage = z.enum(TARGET_LANGUAGES);
export type SourceLanguage = z.infer<typeof SourceLanguage>;
export type TargetLanguage = z.infer<typeof TargetLanguage>;
