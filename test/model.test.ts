import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createAgent } from "../src/agent.js";
import { flushExtensionProviderRegistrations, resolveModel } from "../src/model.js";
import { createAgentRuntime } from "../src/runtime.js";
import { isolatedResourceLoaderWithExtensions } from "../src/resource-loader.js";
import { SettingsManager } from "@earendil-works/pi-coding-agent";

test("resolveModel leaves model selection to Pi when no model id is supplied", () => {
  assert.equal(resolveModel({} as never), undefined);
});

// Mirrors muse-inference's pi.mjs: registers a provider instead of writing models.json.
const museInferenceFactory = (pi: any) => {
  pi.registerProvider("muse-inference", {
    baseUrl: "http://127.0.0.1:8000/v1",
    api: "openai-completions",
    apiKey: "muse-inference",
    models: [{
      id: "glimmer_1_5",
      name: "glimmer_1_5",
      reasoning: true,
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 131072,
      maxTokens: 32768,
    }],
  });
};

async function cleanRuntime() {
  const dir = mkdtempSync(join(tmpdir(), "pi-agent-lib-clean-"));
  return ModelRuntime.create({
    refreshOnCreate: false,
    modelsPath: join(dir, "models.json"),
    authPath: join(dir, "auth.json"),
  });
}

test("flushExtensionProviderRegistrations makes extension-registered models resolvable", async () => {
  const runtime = await cleanRuntime();
  assert.equal(runtime.getModel("muse-inference", "glimmer_1_5"), undefined);
  const loader = await isolatedResourceLoaderWithExtensions({
    cwd: tmpdir(),
    instructions: "Test.",
    settingsManager: SettingsManager.inMemory(),
    resources: { extensionFactories: [museInferenceFactory] },
  });
  assert.deepEqual(flushExtensionProviderRegistrations(runtime, loader), []);
  assert.equal(resolveModel(runtime, "muse-inference/glimmer_1_5")?.id, "glimmer_1_5");
});

test("isolated agent resolves muse-inference/glimmer_1_5 via an explicit extension, without models.json", async () => {
  const instance = await createAgent({
    instructions: "Test agent.",
    runtime: await cleanRuntime(),
    modelId: "muse-inference/glimmer_1_5",
    isolatedResources: { extensionFactories: [museInferenceFactory] },
  });
  try {
    assert.equal(instance.model, "muse-inference/glimmer_1_5");
  } finally {
    instance.dispose();
  }
});

test("AgentRuntime defers a runtime-level modelId until an agent's extensions load", async () => {
  const runtime = await createAgentRuntime({ modelId: "muse-inference/glimmer_1_5" });
  try {
    const instance = await runtime.agent({
      instructions: "Test agent.",
      isolatedResources: { extensionFactories: [museInferenceFactory] },
    });
    try {
      assert.equal(instance.model, "muse-inference/glimmer_1_5");
    } finally {
      instance.dispose();
    }
  } finally {
    runtime.dispose();
  }
});
