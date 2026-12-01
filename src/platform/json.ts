/** A parsed JSON value. */
export type JsonValue = null | boolean | number | string | JsonValue[] | JsonRecord;

/** A parsed JSON object. */
export interface JsonRecord {
  [key: string]: JsonValue;
}

/** True for a JSON object: not null, not an array. */
export function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
