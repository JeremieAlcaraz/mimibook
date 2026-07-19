import { openai } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";

export const DEFAULT_OPENAI_MODEL = "gpt-4.1-mini";

export function createConfiguredOpenAiModel(
  environment: NodeJS.ProcessEnv = process.env,
): LanguageModel | undefined {
  if (!environment.OPENAI_API_KEY?.trim()) return undefined;
  return openai(environment.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL);
}
