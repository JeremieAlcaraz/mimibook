export function serializeStableJson(value: unknown): Uint8Array {
  const normalized = normalize(value, new Set<object>());
  return new TextEncoder().encode(`${JSON.stringify(normalized, null, 2)}\n`);
}

function normalize(value: unknown, ancestors: Set<object>): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("Stable JSON cannot serialize non-finite numbers");
    return value;
  }
  if (typeof value === "object") {
    if (ancestors.has(value)) throw new TypeError("Stable JSON cannot serialize cyclic objects");
    ancestors.add(value);
    const normalized = Array.isArray(value)
      ? value.map((entry) => normalize(entry, ancestors))
      : Object.fromEntries(
          Object.keys(value).sort().flatMap((key) => {
            const entry = (value as Record<string, unknown>)[key];
            return entry === undefined ? [] : [[key, normalize(entry, ancestors)]];
          }),
        );
    ancestors.delete(value);
    return normalized;
  }
  throw new TypeError(`Stable JSON cannot serialize ${typeof value}`);
}
