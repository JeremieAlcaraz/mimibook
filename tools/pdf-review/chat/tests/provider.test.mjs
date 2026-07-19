import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_OPENAI_MODEL, createConfiguredOpenAiModel } from "../dist/server/provider.js";

test("direct OpenAI provider is disabled safely without its server key", () => {
  assert.equal(createConfiguredOpenAiModel({}), undefined);
  assert.equal(createConfiguredOpenAiModel({ OPENAI_API_KEY: "   " }), undefined);
});

test("direct OpenAI provider follows the validated example model contract", () => {
  const defaultModel = createConfiguredOpenAiModel({ OPENAI_API_KEY: "test-only" });
  assert.equal(defaultModel?.provider, "openai.responses");
  assert.equal(defaultModel?.modelId, DEFAULT_OPENAI_MODEL);

  const configured = createConfiguredOpenAiModel({
    OPENAI_API_KEY: "test-only",
    OPENAI_MODEL: "gpt-example",
  });
  assert.equal(configured?.modelId, "gpt-example");
});
