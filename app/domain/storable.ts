import { z } from "zod";

// Unicode mode matches lone surrogates while allowing valid surrogate pairs.
export const isStorableText = (value: string): boolean => !value.includes("\u0000") && !/[\ud800-\udfff]/u.test(value);

export const STORABLE_TEXT_MESSAGE = "Remove unsupported characters";
export const storableTextCheck = z.refine<string>(isStorableText, { error: STORABLE_TEXT_MESSAGE });
export const storableTextSchema = z.string().check(storableTextCheck);

export const storableJsonSchema: z.ZodType<z.JSONType> = z.lazy(() =>
  z.union([
    storableTextSchema,
    z.number(),
    z.boolean(),
    z.null(),
    z.array(storableJsonSchema),
    z.record(storableTextSchema, storableJsonSchema),
  ]),
);
