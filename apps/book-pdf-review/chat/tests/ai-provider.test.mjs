import assert from "node:assert/strict";
import test from "node:test";

import { createProvider, registerProviderFactory, ProviderRegistry } from "../dist/server/ai/provider.js";

function fakeProvider(name) {
  let disposed = false;
  return {
    name,
    capabilities: { fork: false, resume: false, streaming: false, tools: false },
    async createSession() {
      throw new Error("not implemented in fake");
    },
    async forkSession() {
      throw new Error("not implemented in fake");
    },
    async resumeSession() {
      throw new Error("not implemented in fake");
    },
    dispose() {
      disposed = true;
    },
    get disposed() {
      return disposed;
    },
  };
}

test("createProvider resolves a registered factory by config type", async () => {
  const provider = fakeProvider("test-provider");
  registerProviderFactory("test-provider-type", async (config) => {
    assert.equal(config.type, "test-provider-type");
    return provider;
  });

  const created = await createProvider({ type: "test-provider-type" });
  assert.equal(created, provider);
});

test("createProvider throws a clear error for an unregistered type, listing what's available", async () => {
  registerProviderFactory("known-type", async () => fakeProvider("known"));

  await assert.rejects(() => createProvider({ type: "totally-unknown-type" }), (error) => {
    assert.match(error.message, /No AI provider factory registered for type "totally-unknown-type"/);
    assert.match(error.message, /known-type/);
    return true;
  });
});

test("ProviderRegistry registers, retrieves, and defaults to the first instance", () => {
  const registry = new ProviderRegistry();
  const a = fakeProvider("provider-a");
  const b = fakeProvider("provider-b");

  const idA = registry.register(a);
  const idB = registry.register(b, "custom-id");

  assert.equal(idA, "provider-a");
  assert.equal(idB, "custom-id");
  assert.equal(registry.get("provider-a"), a);
  assert.equal(registry.get("custom-id"), b);
  assert.deepEqual(registry.getDefault(), { id: "provider-a", provider: a });
  assert.deepEqual(registry.list(), ["provider-a", "custom-id"]);
  assert.equal(registry.size, 2);
});

test("ProviderRegistry.getByType filters by provider.name, not instance ID", () => {
  const registry = new ProviderRegistry();
  const a = fakeProvider("shared-type");
  const b = fakeProvider("shared-type");
  const c = fakeProvider("other-type");
  registry.register(a, "instance-a");
  registry.register(b, "instance-b");
  registry.register(c, "instance-c");

  assert.deepEqual(registry.getByType("shared-type"), [a, b]);
  assert.deepEqual(registry.getByType("other-type"), [c]);
});

test("ProviderRegistry.dispose disposes and removes a single instance, no-op if missing", () => {
  const registry = new ProviderRegistry();
  const provider = fakeProvider("disposable");
  registry.register(provider, "id-1");

  registry.dispose("does-not-exist");
  assert.equal(registry.size, 1);

  registry.dispose("id-1");
  assert.equal(provider.disposed, true);
  assert.equal(registry.get("id-1"), undefined);
  assert.equal(registry.size, 0);
});

test("ProviderRegistry.disposeAll disposes every instance and clears the registry", () => {
  const registry = new ProviderRegistry();
  const a = fakeProvider("a");
  const b = fakeProvider("b");
  registry.register(a);
  registry.register(b);

  registry.disposeAll();
  assert.equal(a.disposed, true);
  assert.equal(b.disposed, true);
  assert.equal(registry.size, 0);
});
