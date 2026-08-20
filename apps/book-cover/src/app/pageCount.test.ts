import { describe, expect, it } from "vitest";

import { parsePageCountInput } from "./pageCount";

describe("parsePageCountInput", () => {
  it.each([32, 80, 85, 204, 205, 240])("accepts whole page count %s", (pageCount) => {
    expect(parsePageCountInput(String(pageCount), 32)).toEqual({
      valid: true,
      pageCount,
      error: null,
    });
  });

  it.each([
    ["", "Entre le nombre de pages"],
    ["31", "au moins 32 pages"],
    ["32.5", "nombre entier"],
    ["hello", "nombre entier"],
    ["-32", "nombre entier"],
  ])("rejects %j with a useful message", (value, message) => {
    const result = parsePageCountInput(value, 32);
    expect(result.valid).toBe(false);
    expect(result.error).toContain(message);
  });
});
