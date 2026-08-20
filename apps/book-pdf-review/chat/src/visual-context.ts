import { ChatMessageValidationError } from "@jeremie/chat-core";
import { z } from "zod";

export const VISUAL_INPUT_LIMITS = Object.freeze({
  maxFiles: 1,
  maxBytes: 200_000,
  maxWidth: 900,
  maxHeight: 1_200,
  mediaType: "image/webp" as const,
});

export const visualPageSchema = z.object({
  pageNumber: z.number().int().positive().max(10_000),
  mediaType: z.literal(VISUAL_INPUT_LIMITS.mediaType),
  filename: z.string().regex(/^pdf-review-page-[1-9][0-9]*\.webp$/).max(80),
  width: z.number().int().positive().max(VISUAL_INPUT_LIMITS.maxWidth),
  height: z.number().int().positive().max(VISUAL_INPUT_LIMITS.maxHeight),
  bytes: z.number().int().positive().max(VISUAL_INPUT_LIMITS.maxBytes),
}).strict();

export const visualContextSchema = z.object({
  enabled: z.boolean(),
  pages: z.array(visualPageSchema).max(VISUAL_INPUT_LIMITS.maxFiles),
}).strict().superRefine((value, context) => {
  if (value.enabled !== (value.pages.length > 0)) {
    context.addIssue({
      code: "custom",
      message: "Visual context enabled state must match its page metadata.",
    });
  }
});

export type VisualContext = z.infer<typeof visualContextSchema>;

const emptyVisualContext = (): VisualContext => ({ enabled: false, pages: [] });

export function normalizeVisualContext(value: VisualContext | undefined): VisualContext {
  return value ?? emptyVisualContext();
}

type FilePart = {
  type: "file";
  mediaType: string;
  filename?: string;
  url: string;
};

type MessageLike = {
  role?: unknown;
  parts?: unknown;
};

function fail(message: string): never {
  throw new ChatMessageValidationError(message);
}

function decodeWebpDataUrl(url: string): Buffer {
  const encoded = /^data:image\/webp;base64,([A-Za-z0-9+/]+={0,2})$/.exec(url)?.[1];
  if (!encoded || encoded.length % 4 !== 0) fail("Visual context must use a valid WebP data URL.");
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length === 0 || bytes.length > VISUAL_INPUT_LIMITS.maxBytes) {
    fail("Visual context exceeds the allowed encoded size.");
  }
  if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP") {
    fail("Visual context payload is not a WebP image.");
  }
  return bytes;
}

function webpDimensions(bytes: Buffer): { width: number; height: number } {
  const chunk = bytes.toString("ascii", 12, 16);
  if (chunk === "VP8X" && bytes.length >= 30) {
    return {
      width: bytes.readUIntLE(24, 3) + 1,
      height: bytes.readUIntLE(27, 3) + 1,
    };
  }
  if (chunk === "VP8L" && bytes.length >= 25 && bytes.readUInt8(20) === 0x2f) {
    const first = bytes.readUInt8(21);
    const second = bytes.readUInt8(22);
    const third = bytes.readUInt8(23);
    const fourth = bytes.readUInt8(24);
    return {
      width: 1 + first + ((second & 0x3f) << 8),
      height: 1 + (second >> 6) + (third << 2) + ((fourth & 0x0f) << 10),
    };
  }
  if (chunk === "VP8 " && bytes.length >= 30) {
    const frameStart = 20;
    if (bytes.readUInt8(frameStart + 3) === 0x9d && bytes.readUInt8(frameStart + 4) === 0x01 && bytes.readUInt8(frameStart + 5) === 0x2a) {
      return {
        width: bytes.readUInt16LE(frameStart + 6) & 0x3fff,
        height: bytes.readUInt16LE(frameStart + 8) & 0x3fff,
      };
    }
  }
  fail("Visual context WebP dimensions could not be verified.");
}

function fileParts(messages: unknown): Array<{ messageIndex: number; message: MessageLike; part: FilePart }> {
  if (!Array.isArray(messages)) fail("Chat messages must be an array.");
  const files: Array<{ messageIndex: number; message: MessageLike; part: FilePart }> = [];
  messages.forEach((message, messageIndex) => {
    if (!message || typeof message !== "object") return;
    const candidate = message as MessageLike;
    if (!Array.isArray(candidate.parts)) return;
    for (const part of candidate.parts) {
      if (!part || typeof part !== "object" || (part as { type?: unknown }).type !== "file") continue;
      const file = part as Partial<FilePart>;
      if (typeof file.mediaType !== "string" || typeof file.url !== "string") {
        fail("Visual context file parts are malformed.");
      }
      files.push({ messageIndex, message: candidate, part: file as FilePart });
    }
  });
  return files;
}

export function validateVisualInput(options: {
  messages: unknown;
  visualContext: VisualContext;
  visualInputEnabled: boolean;
}): void {
  const files = fileParts(options.messages);
  if (!options.visualContext.enabled) {
    if (files.length > 0) fail("Visual files require explicit visual context opt-in.");
    return;
  }
  if (!options.visualInputEnabled) fail("The configured chat model does not accept visual context.");
  if (files.length !== options.visualContext.pages.length || files.length !== 1) {
    fail("Visual context must contain exactly one bounded image for the current question.");
  }

  const lastMessageIndex = Array.isArray(options.messages) ? options.messages.length - 1 : -1;
  const file = files[0];
  const metadata = options.visualContext.pages[0];
  if (!file || !metadata) fail("Visual context metadata is incomplete.");
  if (file.messageIndex !== lastMessageIndex || file.message.role !== "user") {
    fail("Visual context is allowed only on the latest user message.");
  }
  if (file.part.mediaType !== VISUAL_INPUT_LIMITS.mediaType) {
    fail("Visual context must use image/webp.");
  }

  if (file.part.filename !== metadata.filename) fail("Visual context filename does not match its metadata.");
  const bytes = decodeWebpDataUrl(file.part.url);
  if (bytes.length !== metadata.bytes) fail("Visual context byte size does not match its metadata.");
  const dimensions = webpDimensions(bytes);
  if (dimensions.width !== metadata.width || dimensions.height !== metadata.height) {
    fail("Visual context dimensions do not match its metadata.");
  }
  if (dimensions.width > VISUAL_INPUT_LIMITS.maxWidth || dimensions.height > VISUAL_INPUT_LIMITS.maxHeight) {
    fail("Visual context dimensions exceed the allowed bounds.");
  }
}
