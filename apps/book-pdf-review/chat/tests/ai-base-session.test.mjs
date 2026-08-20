import assert from "node:assert/strict";
import test from "node:test";

import { BaseSession } from "../dist/server/ai/base-session.js";

/** Minimal concrete session exercising the base's protected lifecycle helpers. */
class TestSession extends BaseSession {
  async *query(prompt) {
    const started = this.startQuery();
    if (!started) {
      yield BaseSession.BUSY_ERROR;
      return;
    }
    try {
      yield { type: "text", text: `echo: ${prompt}` };
      if (started.signal.aborted) return;
      this.resolveId(`resolved-${prompt}`);
    } finally {
      this.endQuery(started.gen);
    }
  }
}

test("id falls back to the placeholder before resolveId is called", () => {
  const session = new TestSession({ parentSessionId: null, initialId: "placeholder-1" });
  assert.equal(session.id, "placeholder-1");
  assert.equal(session.parentSessionId, null);
});

test("query resolves the real id and fires onIdResolved once", async () => {
  const session = new TestSession({ parentSessionId: null, initialId: "placeholder-1" });
  const resolutions = [];
  session.onIdResolved = (oldId, newId) => resolutions.push([oldId, newId]);

  const messages = [];
  for await (const message of session.query("hello")) messages.push(message);

  assert.deepEqual(messages, [{ type: "text", text: "echo: hello" }]);
  assert.equal(session.id, "resolved-hello");
  assert.deepEqual(resolutions, [["placeholder-1", "resolved-hello"]]);
  assert.equal(session.isActive, false);
});

test("resolveId is a no-op once already resolved", async () => {
  const session = new TestSession({ parentSessionId: null });
  for await (const _ of session.query("first")) void _;
  for await (const _ of session.query("second")) void _;
  // The id from the *first* resolved query sticks; resolveId ignores later calls.
  assert.equal(session.id, "resolved-first");
});

test("a second concurrent query returns the busy error instead of running", async () => {
  class SlowSession extends BaseSession {
    async *query() {
      const started = this.startQuery();
      if (!started) {
        yield BaseSession.BUSY_ERROR;
        return;
      }
      try {
        await new Promise((resolve) => setTimeout(resolve, 20));
        yield { type: "text", text: "done" };
      } finally {
        this.endQuery(started.gen);
      }
    }
  }
  const session = new SlowSession({ parentSessionId: null });

  const firstIterator = session.query();
  const firstNext = firstIterator.next(); // starts the generator body (startQuery runs)
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(session.isActive, true);

  const second = [];
  for await (const message of session.query()) second.push(message);
  assert.deepEqual(second, [BaseSession.BUSY_ERROR]);

  const firstResult = await firstNext;
  assert.deepEqual(firstResult, { value: { type: "text", text: "done" }, done: false });

  // The generator suspends *at* the yield; endQuery() (in its finally block)
  // only runs once it's driven to completion by a further next() call.
  await firstIterator.next();
  assert.equal(session.isActive, false);
});

test("abort stops an in-flight query and clears active state", async () => {
  class AbortableSession extends BaseSession {
    // eslint-disable-next-line require-yield
    async *query() {
      const started = this.startQuery();
      if (!started) return;
      // Never resolves on its own; only abort() ends it in this test.
      await new Promise(() => {});
    }
  }
  const session = new AbortableSession({ parentSessionId: null });
  const iterator = session.query();
  void iterator.next();
  // Let the async generator body run up to its first await before asserting.
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(session.isActive, true);
  session.abort();
  assert.equal(session.isActive, false);
});
