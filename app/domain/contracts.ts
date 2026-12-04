import { z } from "zod";
import {
  hookTypes,
  productionStyles,
  sceneRoles,
  videoFormats,
  type SceneRole,
  sceneRoleLabels,
} from "./creative-values";
import { artifactIdSchema } from "./ids";
import { storableTextCheck, storableTextSchema } from "./storable";

const text = storableTextSchema.min(1);
const milliseconds = z.int().nonnegative();
const strings = z.array(text);

export const productProfileV1Schema = z
  .object({
    name: text,
    brand: text,
    category: text,
    description: text,
    productUrl: z
      .url({ protocol: /^https?$/u })
      .check(storableTextCheck)
      .optional(),
    imageRefs: strings,
    audience: text,
    useCases: strings,
    features: strings,
    claims: z.array(z.object({ id: text, text, source: text.optional() })),
    offer: text.optional(),
    price: text.optional(),
    callToAction: text.optional(),
    tone: text.optional(),
    mustSay: strings,
    mustAvoid: strings,
  })
  .refine((value) => new Set(value.claims.map((claim) => claim.id)).size === value.claims.length, {
    message: "Claim IDs must be unique",
    path: ["claims"],
  });

export const productProfileV2Schema = productProfileV1Schema.safeExtend({
  briefAngles: z.array(z.object({ name: text, description: text })),
});
export const productProfileSchema = productProfileV2Schema;

const analysisSceneBaseSchema = z.object({
  id: text,
  startMs: milliseconds,
  endMs: milliseconds,
  dialogue: storableTextSchema,
  onScreenText: z.array(z.object({ text, startMs: milliseconds.optional(), endMs: milliseconds.optional() })),
  visualDescription: storableTextSchema,
  framing: storableTextSchema,
  action: storableTextSchema,
  editingNotes: storableTextSchema,
  interpretation: text.optional(),
  referenceFrameArtifactIds: z.array(artifactIdSchema),
  uncertain: z.boolean(),
  notes: text.optional(),
});
const analysisContentBaseSchema = z.object({
  durationMs: milliseconds,
  transcript: z.array(z.object({ startMs: milliseconds, endMs: milliseconds, speaker: text.optional(), text })),
  scenes: z.array(analysisSceneBaseSchema),
  reviewNotes: strings,
});
const uniqueSceneIds = (value: { scenes: { id: string }[] }) =>
  new Set(value.scenes.map((scene) => scene.id)).size === value.scenes.length;
const uniqueSceneIdsIssue = { message: "Scene IDs must be unique", path: ["scenes"] };

// Stored v1 content retains its original validation; only the read adapter adds nulls.
export const analysisContentV1Schema = analysisContentBaseSchema.refine(uniqueSceneIds, uniqueSceneIdsIssue);

const creativeSchema = z.object({
  hook: z
    .object({
      type: z.enum(hookTypes),
      secondaryTypes: z.array(z.enum(hookTypes)).max(2),
      line: storableTextSchema,
      observation: text,
    })
    .refine(
      (hook) =>
        new Set(hook.secondaryTypes).size === hook.secondaryTypes.length && !hook.secondaryTypes.includes(hook.type),
      {
        message: "Secondary hook types must be unique and exclude the primary type",
        path: ["secondaryTypes"],
      },
    ),
  format: z.object({ type: z.enum(videoFormats), style: z.enum(productionStyles), observation: text }),
  whyItWorks: z.array(z.object({ reason: text, sceneIds: strings })).min(1),
});
export const analysisContentSchema = analysisContentBaseSchema
  .extend({
    scenes: z.array(analysisSceneBaseSchema.extend({ role: z.enum(sceneRoles) })),
    creative: creativeSchema,
  })
  .refine(uniqueSceneIds, uniqueSceneIdsIssue);

export const briefContentV1Schema = z
  .object({
    summary: z.object({ product: text, audience: text }),
    concept: text,
    hook: text,
    targetDurationMs: milliseconds.positive(),
    scenes: z.array(
      z.object({
        id: text,
        sourceSceneId: text,
        targetDurationMs: milliseconds.positive(),
        dialogue: storableTextSchema,
        filmingInstructions: z.object({ framing: text, action: text, props: strings, productVisibility: text }),
        onScreenText: strings,
        editingNotes: storableTextSchema,
        supportingClaimIds: strings,
      }),
    ),
    callToAction: text,
    offer: text.optional(),
    checklist: z.object({ shots: strings, props: strings }),
  })
  .refine((value) => new Set(value.scenes.map((scene) => scene.id)).size === value.scenes.length, {
    message: "Scene IDs must be unique",
    path: ["scenes"],
  });

const briefBeatSchema = z
  .object({
    id: text,
    label: text,
    startMs: milliseconds,
    endMs: milliseconds,
    sourceSceneIds: strings.min(1),
    visualActions: strings.min(1),
    talkingPoints: z.array(z.object({ point: text, suggestedLine: storableTextSchema })).min(1),
    supportingClaimIds: strings,
  })
  .refine((beat) => beat.endMs > beat.startMs, {
    message: "Beat end must follow its start",
    path: ["endMs"],
  });
export const briefContentV2Schema = z
  .object({
    conceptName: text,
    overview: z.object({
      product: text,
      visualConcept: text,
      angle: z.object({ name: text, reason: text }),
      format: text,
      audience: text,
      tone: text,
      hookMechanic: text,
      keyRequirements: strings,
    }),
    hookOptions: z.array(z.object({ angle: text, line: text })),
    preFilming: z.array(z.object({ title: text, detail: text })),
    beats: z.array(briefBeatSchema).min(1),
    nonNegotiables: z.array(z.object({ rule: text, reason: text })),
    callToAction: text,
    reviewNotes: strings,
  })
  .refine((content) => new Set(content.beats.map((beat) => beat.id)).size === content.beats.length, {
    message: "Beat IDs must be unique",
    path: ["beats"],
  })
  .refine(
    (content) =>
      content.beats.every((beat, index) => {
        const previous = content.beats[index - 1];
        return previous === undefined || beat.startMs >= previous.endMs;
      }),
    {
      message: "Beats must be ordered and non-overlapping",
      path: ["beats"],
    },
  );
export const briefSegmentSchema = z.object({
  kind: z.enum(["line", "direction", "onScreenText"]),
  text,
});
export const briefContentV3Schema = z
  .object({
    conceptName: text,
    videoType: text,
    scriptSummary: text,
    overview: z.object({ product: text, concept: text, angle: z.object({ name: text, reason: text }) }),
    preFilming: strings,
    adCode: storableTextSchema,
    creatorType: storableTextSchema,
    offer: storableTextSchema,
    hookOptions: z.array(z.object({ angle: text, line: text })),
    beats: z
      .array(
        z
          .object({
            ...briefBeatSchema.shape,
            talkingPoints: z.array(z.object({ segments: z.array(briefSegmentSchema).min(1) })).min(1),
            rules: strings,
          })
          .refine((beat) => beat.endMs > beat.startMs, { message: "Beat end must follow its start", path: ["endMs"] }),
      )
      .min(1),
    reviewNotes: strings,
  })
  .refine((content) => new Set(content.beats.map((beat) => beat.id)).size === content.beats.length, {
    message: "Beat IDs must be unique",
    path: ["beats"],
  })
  .refine(
    (content) =>
      content.beats.every((beat, index) => {
        const previous = content.beats[index - 1];
        return previous === undefined || beat.startMs >= previous.endMs;
      }),
    { message: "Beats must be ordered and non-overlapping", path: ["beats"] },
  );
export const briefContentSchema = briefContentV3Schema;

export const adaptationOptionsSchema = z.object({
  closeness: z.enum(["close"]),
  tone: text.optional(),
  offer: storableTextSchema.optional(),
  allowOnScreenText: z.boolean().optional(),
  targetDurationMs: milliseconds.positive().optional(),
});

export const briefGenerationOptionsSchema = adaptationOptionsSchema.extend({
  adCode: storableTextSchema.optional(),
  creatorType: storableTextSchema.optional(),
});
export type BriefGenerationOptions = z.infer<typeof briefGenerationOptionsSchema>;

export type ProductProfileV1 = z.infer<typeof productProfileV1Schema>;
export type ProductProfile = z.infer<typeof productProfileV2Schema>;
export type AnalysisContentV2 = z.infer<typeof analysisContentSchema>;
export type Creative = z.infer<typeof creativeSchema>;
export type AnalysisContent = Omit<AnalysisContentV2, "creative" | "scenes"> & {
  creative: Creative | null;
  scenes: Array<Omit<AnalysisContentV2["scenes"][number], "role"> & { role: SceneRole | null }>;
};
export type BriefContentV1 = z.infer<typeof briefContentV1Schema>;
export type BriefContentV3 = z.infer<typeof briefContentV3Schema>;
export type BriefContentV2 = z.infer<typeof briefContentV2Schema>;
type LegacyBriefContent = Omit<
  BriefContentV2,
  "conceptName" | "overview" | "hookOptions" | "preFilming" | "beats" | "nonNegotiables" | "reviewNotes"
> & {
  schemaVersion: 1;
  conceptName: null;
  overview: {
    product: string;
    audience: string;
    visualConcept: string;
    hookMechanic: string;
    angle: null;
    format: null;
    tone: null;
    keyRequirements: null;
  };
  hookOptions: null;
  preFilming: null;
  beats: Array<Omit<BriefContentV2["beats"][number], "startMs" | "endMs"> & { startMs: null; endMs: null }>;
  nonNegotiables: null;
  reviewNotes: null;
};
export type BriefContent =
  | (BriefContentV3 & { schemaVersion: 3 })
  | (BriefContentV2 & { schemaVersion: 2 })
  | LegacyBriefContent;
export type AdaptationOptions = z.infer<typeof adaptationOptionsSchema>;

export function checkAnalysisTiming(content: AnalysisContent): string[] {
  const issues: string[] = [];
  let previousEnd = 0;
  for (const scene of content.scenes) {
    if (scene.startMs < previousEnd || scene.endMs <= scene.startMs || scene.endMs > content.durationMs) {
      issues.push(`Invalid timing for scene ${scene.id}`);
    }
    for (const caption of scene.onScreenText) {
      if (
        (caption.startMs !== undefined && (caption.startMs < scene.startMs || caption.startMs > scene.endMs)) ||
        (caption.endMs !== undefined && (caption.endMs < scene.startMs || caption.endMs > scene.endMs)) ||
        (caption.startMs !== undefined && caption.endMs !== undefined && caption.endMs <= caption.startMs)
      ) {
        issues.push(`Invalid caption timing for scene ${scene.id}`);
      }
    }
    previousEnd = scene.endMs;
  }
  for (const segment of content.transcript) {
    if (segment.endMs <= segment.startMs || segment.endMs > content.durationMs)
      issues.push("Invalid transcript timing");
  }
  return issues;
}

export function checkAnalysisReferences(content: AnalysisContentV2): string[] {
  const sceneIds = new Set(content.scenes.map((scene) => scene.id));
  return content.creative.whyItWorks.flatMap((item) =>
    item.sceneIds.filter((id) => !sceneIds.has(id)).map((id) => `Unknown creative scene ${id}`),
  );
}

export function checkBriefReferences(
  content: BriefContentV2 | BriefContentV3,
  analysis: AnalysisContent,
  product: ProductProfileV1,
): string[] {
  const scenes = new Set(analysis.scenes.map((scene) => scene.id));
  const claims = new Set(product.claims.map((claim) => claim.id));
  return content.beats.flatMap((beat) => [
    ...beat.sourceSceneIds.filter((id) => !scenes.has(id)).map((id) => `Unknown source scene ${id}`),
    ...beat.supportingClaimIds.filter((id) => !claims.has(id)).map((id) => `Unknown supporting claim ${id}`),
    ...(beat.endMs > analysis.durationMs ? [`Invalid timing for beat ${beat.id}`] : []),
  ]);
}

// Dispatch by stored schema version so future contracts can coexist with v1 snapshots.
export function parseVersionContent(kind: "product", schemaVersion: number, value: unknown): ProductProfile;
export function parseVersionContent(kind: "analysis", schemaVersion: number, value: unknown): AnalysisContent;
export function parseVersionContent(
  kind: "brief",
  schemaVersion: number,
  value: unknown,
  analysis?: AnalysisContent,
): BriefContent;
export function parseVersionContent(
  kind: "product" | "analysis" | "brief",
  schemaVersion: number,
  value: unknown,
  analysis?: AnalysisContent,
): ProductProfile | AnalysisContent | BriefContent {
  switch (schemaVersion) {
    case 1:
      switch (kind) {
        case "product":
          // Both versions mean no angles to choose from; [] also keeps stored sample products matching.
          return { ...productProfileV1Schema.parse(value), briefAngles: [] };
        case "analysis": {
          const legacy = analysisContentV1Schema.parse(value);
          return { ...legacy, creative: null, scenes: legacy.scenes.map((scene) => ({ ...scene, role: null })) };
        }
        case "brief": {
          const legacy = briefContentV1Schema.parse(value);
          return {
            schemaVersion: 1,
            conceptName: null,
            overview: {
              ...legacy.summary,
              visualConcept: legacy.concept,
              hookMechanic: legacy.hook,
              angle: null,
              format: null,
              tone: null,
              keyRequirements: null,
            },
            hookOptions: null,
            preFilming: null,
            nonNegotiables: null,
            beats: legacy.scenes.map((scene, index) => {
              const role = analysis?.scenes.find((source) => source.id === scene.sourceSceneId)?.role;
              return {
                id: scene.id,
                label: role ? sceneRoleLabels[role] : `Scene ${index + 1}`,
                startMs: null,
                endMs: null,
                sourceSceneIds: [scene.sourceSceneId],
                visualActions: [
                  scene.filmingInstructions.framing,
                  scene.filmingInstructions.action,
                  scene.filmingInstructions.productVisibility,
                ],
                talkingPoints: [{ point: scene.filmingInstructions.action, suggestedLine: scene.dialogue }],
                supportingClaimIds: scene.supportingClaimIds,
              };
            }),
            callToAction: legacy.callToAction,
            reviewNotes: null,
          };
        }
        default:
          throw kind satisfies never;
      }
    case 2:
      switch (kind) {
        case "analysis":
          return analysisContentSchema.parse(value);
        case "product":
          return productProfileV2Schema.parse(value);
        case "brief":
          return { ...briefContentV2Schema.parse(value), schemaVersion: 2 };
        default:
          throw kind satisfies never;
      }
    case 3:
      switch (kind) {
        case "brief":
          return { ...briefContentV3Schema.parse(value), schemaVersion: 3 };
        case "product":
        case "analysis":
          throw new Error(`Unsupported ${kind} schema version ${schemaVersion}`);
        default:
          throw kind satisfies never;
      }
    default:
      throw new Error(`Unsupported ${kind} schema version ${schemaVersion}`);
  }
}
