import assert from "node:assert/strict";
import test from "node:test";

import {
  VISUAL_INPUT_LIMITS,
  validateVisualInput,
  visualContextSchema,
} from "../dist/server/visual-context.js";

const WEBP_BASE64 = "UklGRiIAAABXRUJQVlA4IC4AAACwAQCdASoBAAEAAUAmJQBOgCHwAP7+5/A=";
const WEBP_URL = `data:image/webp;base64,${WEBP_BASE64}`;
const WEBP_BYTES = Buffer.from(WEBP_BASE64, "base64").length;

const metadata = {
  pageNumber: 3,
  mediaType: "image/webp",
  filename: "pdf-review-page-3.webp",
  width: 1,
  height: 1,
  bytes: WEBP_BYTES,
};

function messagesWithFile(overrides = {}) {
  return [{
    id: "question-1",
    role: "user",
    parts: [
      { type: "text", text: "La mise en page est-elle équilibrée ?" },
      {
        type: "file",
        mediaType: "image/webp",
        filename: metadata.filename,
        url: WEBP_URL,
        ...overrides,
      },
    ],
  }];
}

test("visual context schema keeps one WebP page within strict limits", () => {
  assert.deepEqual(visualContextSchema.parse({ enabled: true, pages: [metadata] }), { enabled: true, pages: [metadata] });
  assert.throws(() => visualContextSchema.parse({ enabled: false, pages: [metadata] }));
  assert.throws(() => visualContextSchema.parse({ enabled: true, pages: [{ ...metadata, width: VISUAL_INPUT_LIMITS.maxWidth + 1 }] }));
  assert.throws(() => visualContextSchema.parse({ enabled: true, pages: [metadata, metadata] }));
});

test("visual input accepts one verified WebP on the latest user message", () => {
  assert.doesNotThrow(() => validateVisualInput({
    messages: messagesWithFile(),
    visualContext: { enabled: true, pages: [metadata] },
    visualInputEnabled: true,
  }));
});

test("visual input requires opt-in and provider support", () => {
  assert.throws(() => validateVisualInput({
    messages: messagesWithFile(),
    visualContext: { enabled: false, pages: [] },
    visualInputEnabled: true,
  }), /explicit visual context opt-in/);
  assert.throws(() => validateVisualInput({
    messages: messagesWithFile(),
    visualContext: { enabled: true, pages: [metadata] },
    visualInputEnabled: false,
  }), /does not accept visual context/);
});

test("visual input rejects stale, malformed, or mismatched files", () => {
  assert.throws(() => validateVisualInput({
    messages: [...messagesWithFile(), { id: "question-2", role: "user", parts: [{ type: "text", text: "Et maintenant ?" }] }],
    visualContext: { enabled: true, pages: [metadata] },
    visualInputEnabled: true,
  }), /latest user message/);
  assert.throws(() => validateVisualInput({
    messages: messagesWithFile({ mediaType: "image/png" }),
    visualContext: { enabled: true, pages: [metadata] },
    visualInputEnabled: true,
  }), /image\/webp/);
  assert.throws(() => validateVisualInput({
    messages: messagesWithFile({ url: "data:image/webp;base64,not-base64" }),
    visualContext: { enabled: true, pages: [metadata] },
    visualInputEnabled: true,
  }), /valid WebP data URL/);
  assert.throws(() => validateVisualInput({
    messages: messagesWithFile(),
    visualContext: { enabled: true, pages: [{ ...metadata, bytes: metadata.bytes + 1 }] },
    visualInputEnabled: true,
  }), /byte size/);
  assert.throws(() => validateVisualInput({
    messages: messagesWithFile(),
    visualContext: { enabled: true, pages: [{ ...metadata, width: 2 }] },
    visualInputEnabled: true,
  }), /dimensions/);
});
