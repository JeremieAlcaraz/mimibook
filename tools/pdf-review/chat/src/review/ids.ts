import { z } from "zod";

const ULID_PATTERN = "[0-9A-HJKMNP-TV-Z]{26}";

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

export type ReviewSessionId = z.infer<typeof reviewSessionIdSchema>;
export type ReviewAnnotationId = z.infer<typeof reviewAnnotationIdSchema>;
export type ReviewMessageId = z.infer<typeof reviewMessageIdSchema>;
export type ReviewEventId = z.infer<typeof reviewEventIdSchema>;
