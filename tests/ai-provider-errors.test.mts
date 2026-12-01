import { test } from "node:test";
import assert from "node:assert/strict";
import { providerError } from "../src/lib/ai/provider.ts";

test("a refused AI key says where to fix it, for every provider", () => {
  for (const [p, status, msg] of [
    ["anthropic", 401, "invalid x-api-key"],
    ["openai", 401, "Incorrect API key provided: sk-..."],
    ["gemini", 400, "API key not valid. Please pass a valid API key."],
    ["anthropic", 403, undefined],
  ] as const) {
    const e = providerError(p, status, msg);
    assert.match(e.message, /refused your API key/, `${p} ${status}`);
    assert.match(e.message, /Settings → AI provider/);
    assert.ok(!e.message.includes("sk-"), "never echoes the key");
  }
});

test("other provider errors pass through unchanged", () => {
  assert.equal(providerError("anthropic", 529, "Overloaded").message, "Overloaded");
  assert.equal(providerError("openai", 500, undefined).message, "OpenAI error 500");
});
