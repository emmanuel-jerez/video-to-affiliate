import { z } from "zod";
import { expect, it } from "vitest";
import { analysisContentSchema } from "../app/domain/contracts";
import { analysisResponseSchemaFor } from "../app/domain/analysis-prompt";
import { hookTypes, videoFormats, productionStyles, sceneRoles } from "../app/domain/creative-values";

it.each([null, 15000, 180000])(
  "keeps required fields and enums aligned, with bounded integer timings (duration %s)",
  (durationMs) => {
    const domain = z.toJSONSchema(analysisContentSchema);
    const analysisResponseSchema = analysisResponseSchemaFor(durationMs);
    const timingFields: string[] = [];
    const walk = (source: z.core.JSONSchema.BaseSchema, target: z.core.JSONSchema.BaseSchema) => {
      if (source.type === "object") {
        for (const key of source.required ?? []) {
          if (key === "referenceFrameArtifactIds") continue;
          expect(target.required).toContain(key);
        }
        for (const [key, value] of Object.entries(source.properties ?? {})) {
          if (key === "referenceFrameArtifactIds" || typeof value !== "object") continue;
          const next = target.properties?.[key];
          expect(typeof next).toBe("object");
          if (next && typeof next === "object") {
            if (["durationMs", "startMs", "endMs"].includes(key)) {
              timingFields.push(key);
              expect(next).toMatchObject({ type: "integer", minimum: 0 });
              if (durationMs !== null) expect(next.maximum).toBe(durationMs);
            }
            walk(value, next);
          }
        }
      }
      if (source.enum) expect(target.enum).toEqual(source.enum);
      if (
        source.items &&
        typeof source.items === "object" &&
        !Array.isArray(source.items) &&
        target.items &&
        typeof target.items === "object" &&
        !Array.isArray(target.items)
      )
        walk(source.items, target.items);
    };
    walk(domain, analysisResponseSchema);
    expect(timingFields.sort()).toEqual(["durationMs", "endMs", "endMs", "endMs", "startMs", "startMs", "startMs"]);
    const enums: unknown[] = [];
    const collect = (schema: z.core.JSONSchema.BaseSchema) => {
      if (schema.enum) enums.push(schema.enum);
      for (const child of Object.values(schema.properties ?? {})) if (typeof child === "object") collect(child);
      if (schema.items && typeof schema.items === "object" && !Array.isArray(schema.items)) collect(schema.items);
    };
    collect(analysisResponseSchema);
    expect(enums).toEqual(
      expect.arrayContaining([
        Array.from(hookTypes),
        Array.from(videoFormats),
        Array.from(productionStyles),
        Array.from(sceneRoles),
      ]),
    );
  },
);
