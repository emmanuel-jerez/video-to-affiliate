import { randomUUID } from "node:crypto";
import type { z } from "zod";

export const randomId = <S extends z.ZodType<string, string>>(schema: S): z.output<S> => schema.parse(randomUUID());
