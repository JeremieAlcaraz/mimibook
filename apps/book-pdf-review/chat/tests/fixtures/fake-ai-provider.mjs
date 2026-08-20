/** A minimal AIProvider/AISession test double (T02's contract), scripted with a fixed AIMessage sequence. */
export function fakeProvider(script) {
  const sessions = [];
  return {
    name: "fake-provider",
    capabilities: { fork: false, resume: false, streaming: true, tools: true },
    async createSession(options) {
      const session = {
        id: "fake-session-1",
        parentSessionId: null,
        isActive: false,
        abort: () => {},
        async *query() {
          for (const message of script) yield message;
        },
      };
      sessions.push({ options, session });
      return session;
    },
    async forkSession() {
      throw new Error("not supported by fakeProvider");
    },
    async resumeSession() {
      throw new Error("not supported by fakeProvider");
    },
    dispose() {},
    sessions,
  };
}
