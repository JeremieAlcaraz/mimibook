import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DocumentAIChatPanel } from "./DocumentAIChatPanel";
import type { ChatEntry } from "../lib/chatEntries";

function entry(overrides: Partial<ChatEntry> = {}): ChatEntry {
  return {
    id: "u1",
    questionText: "What is this book about?",
    responseText: "It's about attention.",
    isStreaming: false,
    ...overrides,
  };
}

describe("DocumentAIChatPanel", () => {
  it("renders provider, model, and reasoning controls and persists changes", async () => {
    const user = userEvent.setup();
    const onSettingsChange = vi.fn();
    render(
      <DocumentAIChatPanel
        entries={[]}
        isStreaming={false}
        contextSummary=""
        onAsk={vi.fn()}
        settings={{ provider: "pi-coding-agent", model: "clover/gpt-5.6-luna", reasoning: "auto" }}
        onSettingsChange={onSettingsChange}
        capabilities={{
          chat: true,
          visual_input: false,
          providers: [{
            id: "pi-coding-agent",
            label: "Pi",
            models: [{ id: "clover/gpt-5.6-luna", label: "GPT 5.6 Luna", default: true, reasoningEfforts: [{ id: "auto", label: "Auto" }, { id: "high", label: "High" }] }],
            capabilities: { tools: true, streaming: true, fork: false, resume: false },
          }],
        }}
      />,
    );
    await user.selectOptions(screen.getByRole("combobox", { name: "AI reasoning" }), "high");
    expect(onSettingsChange).toHaveBeenCalledWith({ provider: "pi-coding-agent", model: "clover/gpt-5.6-luna", reasoning: "high" });
  });

  it("shows the empty state with no entries", () => {
    render(
      <DocumentAIChatPanel entries={[]} isStreaming={false} contextSummary="Waiting…" onAsk={vi.fn()} />,
    );
    expect(screen.getByText("Ask about this document.")).toBeInTheDocument();
  });

  it("renders question and response text for each entry", () => {
    render(
      <DocumentAIChatPanel
        entries={[entry()]}
        isStreaming={false}
        contextSummary="Sending: page 1"
        onAsk={vi.fn()}
      />,
    );
    expect(screen.getByText("What is this book about?")).toBeInTheDocument();
    expect(screen.getByText("It's about attention.")).toBeInTheDocument();
    expect(screen.getByText("Sending: page 1")).toBeInTheDocument();
  });

  it("shows a thinking indicator while streaming with no response text yet", () => {
    render(
      <DocumentAIChatPanel
        entries={[entry({ responseText: "", isStreaming: true })]}
        isStreaming
        contextSummary=""
        onAsk={vi.fn()}
      />,
    );
    expect(screen.getByText("Thinking...")).toBeInTheDocument();
  });

  it("shows the entry's error instead of response text", () => {
    render(
      <DocumentAIChatPanel
        entries={[entry({ responseText: "", error: "boom" })]}
        isStreaming={false}
        contextSummary=""
        onAsk={vi.fn()}
      />,
    );
    expect(screen.getByText("boom")).toBeInTheDocument();
  });

  it("sends the typed question and clears the input", async () => {
    const user = userEvent.setup();
    const onAsk = vi.fn();
    render(<DocumentAIChatPanel entries={[]} isStreaming={false} contextSummary="" onAsk={onAsk} />);

    const textarea = screen.getByPlaceholderText("Ask about this document...");
    await user.type(textarea, "Hello?");
    await user.click(screen.getByRole("button", { name: "Send AI question" }));

    expect(onAsk).toHaveBeenCalledWith("Hello?");
    expect(textarea).toHaveValue("");
  });

  it("sends on Cmd/Ctrl+Enter", async () => {
    const user = userEvent.setup();
    const onAsk = vi.fn();
    render(<DocumentAIChatPanel entries={[]} isStreaming={false} contextSummary="" onAsk={onAsk} />);

    await user.type(
      screen.getByPlaceholderText("Ask about this document..."),
      "Hello?{Control>}{Enter}{/Control}",
    );
    expect(onAsk).toHaveBeenCalledWith("Hello?");
  });

  it("shows Stop instead of Send while streaming, and calls onStop", async () => {
    const user = userEvent.setup();
    const onStop = vi.fn();
    render(
      <DocumentAIChatPanel entries={[]} isStreaming contextSummary="" onAsk={vi.fn()} onStop={onStop} />,
    );

    expect(screen.queryByRole("button", { name: "Send AI question" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Stop generating" }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("requires a selected proposal before accepting a hosted correction", () => {
    render(<DocumentAIChatPanel entries={[]} isStreaming={false} contextSummary="" onAsk={vi.fn()} canAsk={false} />);
    expect(screen.getByPlaceholderText(/Créez une proposition/)).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send AI question" })).toBeDisabled();
  });

  it("disables the input while streaming", () => {
    render(<DocumentAIChatPanel entries={[]} isStreaming contextSummary="" onAsk={vi.fn()} />);
    expect(screen.getByPlaceholderText("Ask about this document...")).toBeDisabled();
  });
});
