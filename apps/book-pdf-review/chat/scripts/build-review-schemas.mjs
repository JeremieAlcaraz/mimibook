import { mkdir, writeFile } from "node:fs/promises";

import { renderSchemaArtifact, schemaArtifacts } from "./review-schema-artifacts.mjs";

const outputDirectory = new URL("../../schema/v1/", import.meta.url);
await mkdir(outputDirectory, { recursive: true });

for (const [filename, title, schema] of schemaArtifacts) {
  await writeFile(new URL(filename, outputDirectory), renderSchemaArtifact(filename, title, schema));
  console.log(`Wrote apps/book-pdf-review/schema/v1/${filename}`);
}
