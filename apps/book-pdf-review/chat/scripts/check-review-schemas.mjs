import { readFile } from "node:fs/promises";

import { renderSchemaArtifact, schemaArtifacts } from "./review-schema-artifacts.mjs";

const outputDirectory = new URL("../../schema/v1/", import.meta.url);
const failures = [];

for (const [filename, title, schema] of schemaArtifacts) {
  const expected = renderSchemaArtifact(filename, title, schema);
  let actual;
  try {
    actual = await readFile(new URL(filename, outputDirectory), "utf8");
  } catch {
    failures.push(`${filename} is missing`);
    continue;
  }
  if (actual !== expected) failures.push(`${filename} is stale`);
}

if (failures.length) {
  console.error(`FAIL review schema check: ${failures.join("; ")}`);
  console.error("Run the server build followed by node scripts/build-review-schemas.mjs.");
  process.exit(1);
}

console.log(`PASS review schema check (${schemaArtifacts.length} versioned artifacts)`);
