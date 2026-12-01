import { z } from 'zod';

/** A parsed JSON value. */
export type JsonValue = null | boolean | number | string | JsonValue[] | JsonRecord;

/** A parsed JSON object. */
export interface JsonRecord {
  [key: string]: JsonValue;
}

export const jsonText = z.string();
/** Rejects NaN and ±Infinity (zod `number()` is finite-only). */
export const jsonFinite = z.number();
/** Every number primitive, including NaN and ±Infinity (`JSON.stringify` writes those as null). */
export const jsonNumber = z.union([z.number(), z.nan(), z.literal(Infinity), z.literal(-Infinity)]);
/** `Number.isInteger`, so 1e300 passes (`z.number().int()` stops at 2**53). */
export const jsonInt = jsonNumber.refine(Number.isInteger);
export const jsonBool = z.boolean();
const jsonRecord = z.looseObject({});

/** True for a JSON object: not null, not an array. */
export function isJsonRecord(value: unknown): value is JsonRecord {
  return jsonRecord.safeParse(value).success;
}

/** True for any value `JSON.parse` can return. */
export function isJsonValue(value: unknown): value is JsonValue {
  return (
    value === null ||
    jsonText.safeParse(value).success ||
    jsonNumber.safeParse(value).success ||
    jsonBool.safeParse(value).success ||
    Array.isArray(value) ||
    jsonRecord.safeParse(value).success
  );
}
