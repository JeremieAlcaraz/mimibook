import { createHash } from "node:crypto";

import { reviewVisualAssetSchema, type ReviewVisualAsset } from "./schema.js";

export class ReviewAssetValidationError extends Error {
  override readonly name: string = "ReviewAssetValidationError";
}

function webpDimensions(bytes: Buffer): { width: number; height: number } {
  const chunk = bytes.toString("ascii", 12, 16);
  if (chunk === "VP8X" && bytes.length >= 30) {
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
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
    if (
      bytes.readUInt8(frameStart + 3) === 0x9d
      && bytes.readUInt8(frameStart + 4) === 0x01
      && bytes.readUInt8(frameStart + 5) === 0x2a
    ) {
      return {
        width: bytes.readUInt16LE(frameStart + 6) & 0x3fff,
        height: bytes.readUInt16LE(frameStart + 8) & 0x3fff,
      };
    }
  }
  throw new ReviewAssetValidationError("Review visual asset dimensions could not be verified.");
}

export function validateReviewVisualAsset(metadataInput: ReviewVisualAsset, contentInput: Uint8Array): Buffer {
  const metadata = reviewVisualAssetSchema.parse(metadataInput);
  const content = Buffer.from(contentInput);
  if (content.length !== metadata.byteSize) {
    throw new ReviewAssetValidationError("Review visual asset byte size does not match its metadata.");
  }
  if (content.toString("ascii", 0, 4) !== "RIFF" || content.toString("ascii", 8, 12) !== "WEBP") {
    throw new ReviewAssetValidationError("Review visual asset is not a WebP image.");
  }
  const dimensions = webpDimensions(content);
  if (dimensions.width !== metadata.width || dimensions.height !== metadata.height) {
    throw new ReviewAssetValidationError("Review visual asset dimensions do not match its metadata.");
  }
  const digest = createHash("sha256").update(content).digest("hex");
  if (digest !== metadata.sha256) {
    throw new ReviewAssetValidationError("Review visual asset SHA-256 does not match its metadata.");
  }
  return content;
}
