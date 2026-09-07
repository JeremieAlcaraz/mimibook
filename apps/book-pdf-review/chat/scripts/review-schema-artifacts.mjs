import { z } from "zod";

import {
  proposalSchema,
  proposalTransitionSchema,
} from "../dist/server/proposals/schema.js";
import {
  reviewAnnotationSchema,
  reviewEventSchema,
  reviewResolutionEvidenceSchema,
  reviewSessionSchema,
  reviewThreadMessageSchema,
  reviewVisualAssetSchema,
} from "../dist/server/review/schema.js";

export const schemaArtifacts = Object.freeze([
  ["review-session.schema.json", "PDF Review session v1", reviewSessionSchema],
  ["review-annotation.schema.json", "PDF Review annotation v1", reviewAnnotationSchema],
  ["review-thread-message.schema.json", "PDF Review thread message v1", reviewThreadMessageSchema],
  ["review-evidence.schema.json", "PDF Review resolution evidence v1", reviewResolutionEvidenceSchema],
  ["review-event.schema.json", "PDF Review event v1", reviewEventSchema],
  ["review-visual-asset.schema.json", "PDF Review visual asset v1", reviewVisualAssetSchema],
  ["copilot-proposal.schema.json", "Mimibook Copilot proposal v1", proposalSchema],
  ["copilot-proposal-transition.schema.json", "Mimibook Copilot proposal transition v1", proposalTransitionSchema],
]);

export function renderSchemaArtifact(filename, title, schema) {
  const document = z.toJSONSchema(schema, {
    target: "draft-2020-12",
    unrepresentable: "any",
  });
  return `${JSON.stringify({
    $id: `https://host.tailnet.example/jeremiealcaraz/mimibook/raw/branch/main/apps/book-pdf-review/schema/v1/${filename}`,
    title,
    ...document,
  }, null, 2)}\n`;
}
