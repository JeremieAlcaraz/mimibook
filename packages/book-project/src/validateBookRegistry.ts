import { Ajv2020, type AnySchema, type ValidateFunction } from "ajv/dist/2020.js";

import compositionSchema from "../schemas/cover-composition.schema.json" with { type: "json" };
import registrySchema from "../schemas/book-registry.schema.json" with { type: "json" };
import type { BookRegistryV1 } from "./bookRegistry.js";
import { BookProjectError } from "./errors.js";
import { isBookProjectRelativePath } from "./resolveBookPath.js";

const ajv = new Ajv2020({ allErrors: true, strict: true });
ajv.addFormat("book-project-relative-path", {
  type: "string",
  validate: isBookProjectRelativePath,
});
ajv.addSchema(compositionSchema as AnySchema);
const validate = ajv.compile<BookRegistryV1>(registrySchema as AnySchema);

export function validateBookRegistry(value: unknown): BookRegistryV1 {
  assertRegistry(value, validate);
  return value;
}

function assertRegistry(value: unknown, validator: ValidateFunction<BookRegistryV1>): asserts value is BookRegistryV1 {
  if (validator(value)) return;
  const details = (validator.errors ?? [])
    .map((error) => `${error.instancePath || "/"} ${error.message ?? error.keyword}`)
    .sort();
  throw new BookProjectError("SCHEMA_VALIDATION", "Compiled book registry violates its schema", {
    source: "book.registry.json",
    details,
  });
}
