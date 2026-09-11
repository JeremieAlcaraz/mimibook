import { beforeEach, describe, expect, it, vi } from "vitest";

const transportOptions = vi.hoisted(() => ({ current: null as null | { prepareRequest: () => Promise<{ headers: Record<string, string> }> } }));

vi.mock("@jeremie/chat-client", () => ({
  createPortableChatTransport: vi.fn((options) => {
    transportOptions.current = options;
    return { fixture: true };
  }),
  ObservableChat: class {
    constructor(readonly options: unknown) {}
  },
}));

import { createPdfReviewChat } from "./chatClient";

describe("createPdfReviewChat", () => {
  beforeEach(() => { transportOptions.current = null; });

  it("binds every hosted request to the selected proposal", async () => {
    createPdfReviewChat({
      getResource: async () => ({
        pageNumber: 1,
        visibleText: "",
        selectedText: "",
        sourceBlockIds: [],
        visualContext: { enabled: false, pages: [] },
      }),
      getProposalId: () => "prp_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      getSettings: () => ({ provider: "pi-coding-agent", model: "fixture", reasoning: "low" }),
      onChange: () => undefined,
    });
    const request = await transportOptions.current?.prepareRequest();
    expect(request?.headers).toMatchObject({
      "x-mimibook-proposal-id": "prp_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      "x-pdf-review-provider": "pi-coding-agent",
    });
  });

  it("omits the proposal header rather than inventing an authority", async () => {
    createPdfReviewChat({
      getResource: async () => ({
        pageNumber: 1,
        visibleText: "",
        selectedText: "",
        sourceBlockIds: [],
        visualContext: { enabled: false, pages: [] },
      }),
      getProposalId: () => undefined,
      onChange: () => undefined,
    });
    const request = await transportOptions.current?.prepareRequest();
    expect(request?.headers).not.toHaveProperty("x-mimibook-proposal-id");
  });
});
