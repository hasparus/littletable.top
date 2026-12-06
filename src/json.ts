/** Any value JSON.parse can return. */
export type Json = boolean | null | number | string | Json[] | { [key: string]: Json | undefined };

/** Reads a field of a JSON object, or nothing when the value is not an object. */
export function fieldOf(value: Json, key: string) {
  return value instanceof Object && !Array.isArray(value) ? value[key] : undefined;
}
