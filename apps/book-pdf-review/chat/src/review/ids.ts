import { randomBytes } from "node:crypto";

import { z } from "zod";

const ULID_PATTERN = "[0-9A-HJKMNP-TV-Z]{26}";
const CROCKFORD_BASE32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const MAX_ULID_TIMESTAMP = 281_474_976_710_655;

function prefixedIdSchema(prefix: string) {
  return z.string().regex(
    new RegExp(`^${prefix}_${ULID_PATTERN}$`),
    `Expected a ${prefix}_ prefixed ULID.`,
  );
}

export const reviewSessionIdSchema = prefixedIdSchema("rev");
export const reviewAnnotationIdSchema = prefixedIdSchema("ann");
export const reviewMessageIdSchema = prefixedIdSchema("msg");
export const reviewEventIdSchema = prefixedIdSchema("evt");
export const reviewAssetIdSchema = prefixedIdSchema("ast");
export const proposalIdSchema = prefixedIdSchema("prp");

export type ReviewSessionId = z.infer<typeof reviewSessionIdSchema>;
export type ReviewAnnotationId = z.infer<typeof reviewAnnotationIdSchema>;
export type ReviewMessageId = z.infer<typeof reviewMessageIdSchema>;
export type ReviewEventId = z.infer<typeof reviewEventIdSchema>;
export type ReviewAssetId = z.infer<typeof reviewAssetIdSchema>;
export type ProposalId = z.infer<typeof proposalIdSchema>;

function encodeUlid(timestamp: number, entropy: Uint8Array): string {
  if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > MAX_ULID_TIMESTAMP) {
    throw new RangeError("ULID timestamp must be an integer representable in 48 bits.");
  }
  if (entropy.length !== 10) throw new RangeError("ULID entropy must contain exactly 10 bytes.");

  let value = BigInt(timestamp);
  for (const byte of entropy) value = (value << 8n) | BigInt(byte);
  let encoded = "";
  for (let index = 0; index < 26; index += 1) {
    encoded = CROCKFORD_BASE32[Number(value & 31n)] + encoded;
    value >>= 5n;
  }
  return encoded;
}

function createPrefixedId(prefix: string, timestamp = Date.now(), entropy = randomBytes(10)): string {
  return `${prefix}_${encodeUlid(timestamp, entropy)}`;
}

export function createReviewSessionId(timestamp?: number): ReviewSessionId {
  return reviewSessionIdSchema.parse(createPrefixedId("rev", timestamp));
}

export function createReviewAnnotationId(timestamp?: number): ReviewAnnotationId {
  return reviewAnnotationIdSchema.parse(createPrefixedId("ann", timestamp));
}

export function createReviewMessageId(timestamp?: number): ReviewMessageId {
  return reviewMessageIdSchema.parse(createPrefixedId("msg", timestamp));
}

export function createReviewEventId(timestamp?: number): ReviewEventId {
  return reviewEventIdSchema.parse(createPrefixedId("evt", timestamp));
}

export function createReviewAssetId(timestamp?: number): ReviewAssetId {
  return reviewAssetIdSchema.parse(createPrefixedId("ast", timestamp));
}

export function createProposalId(timestamp?: number): ProposalId {
  return proposalIdSchema.parse(createPrefixedId("prp", timestamp));
}
