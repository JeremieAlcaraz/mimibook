export type BookProjectErrorCode =
  | "INVALID_YAML"
  | "SCHEMA_VALIDATION"
  | "DUPLICATE_ID"
  | "UNKNOWN_REFERENCE"
  | "UNSAFE_PATH"
  | "PATH_ESCAPE"
  | "INVALID_MANIFEST"
  | "MISSING_SOURCE"
  | "INVALID_OUTPUT";

export class BookProjectError extends Error {
  readonly code: BookProjectErrorCode;
  readonly source: string;
  readonly details: readonly string[];

  constructor(
    code: BookProjectErrorCode,
    message: string,
    options: Readonly<{ source?: string; details?: readonly string[]; cause?: unknown }> = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "BookProjectError";
    this.code = code;
    this.source = options.source ?? "book-project";
    this.details = options.details ?? [];
  }
}
