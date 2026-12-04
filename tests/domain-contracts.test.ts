import { expect, it } from "vitest";
import {
  adaptationOptionsSchema,
  briefGenerationOptionsSchema,
  analysisContentSchema,
  briefContentSchema,
  checkAnalysisTiming,
  checkBriefReferences,
  parseVersionContent,
  productProfileSchema,
} from "../app/domain/contracts";
import {
  analysisVersionInputSchema,
  analysisCompletionInputSchema,
  briefVersionInputSchema,
  jobInputSchema,
  sourceVideoInputSchema,
} from "../app/domain/records";
import { analysisFixture, briefV3Fixture as briefFixture, productFixture } from "./domain-fixtures";

it("accepts labeled fixture contracts while retaining observations, interpretation, and uncertainty", () => {
  expect(productProfileSchema.parse(productFixture)).toEqual(productFixture);
  expect(analysisContentSchema.parse(analysisFixture)).toEqual(analysisFixture);
  expect(briefContentSchema.parse(briefFixture)).toEqual(briefFixture);
  expect(adaptationOptionsSchema.parse({ closeness: "close" })).toEqual({ closeness: "close" });
});

const textCases = [
  { label: "NUL", text: "bad\u0000text", accepted: false },
  { label: "lone high surrogate", text: "bad\ud800text", accepted: false },
  { label: "lone low surrogate", text: "bad\udc00text", accepted: false },
  { label: "emoji, replacement character, and literal escape", text: "ok😀�\\u0000", accepted: true },
];

it.each(textCases)("validates nested content text: $label", ({ text, accepted }) => {
  const scene = analysisFixture.scenes[0];
  const briefScene = briefFixture.beats[0];
  const claim = productFixture.claims[0];
  if (!scene || !briefScene || !claim) throw new Error("Expected fixture scenes and claim");
  for (const { label, schema, value } of [
    {
      label: "product claim source",
      schema: productProfileSchema,
      value: { ...productFixture, claims: [{ ...claim, source: text }] },
    },
    { label: "product array", schema: productProfileSchema, value: { ...productFixture, imageRefs: [text] } },
    {
      label: "product URL",
      schema: productProfileSchema,
      value: { ...productFixture, productUrl: `https://example.com/${text}` },
    },
    {
      label: "analysis dialogue",
      schema: analysisContentSchema,
      value: { ...analysisFixture, scenes: [{ ...scene, dialogue: text }] },
    },
    {
      label: "analysis on-screen text",
      schema: analysisContentSchema,
      value: { ...analysisFixture, scenes: [{ ...scene, onScreenText: [{ text }] }] },
    },
    ...[
      {
        label: "hook line",
        creative: { ...analysisFixture.creative, hook: { ...analysisFixture.creative.hook, line: text } },
      },
      {
        label: "hook observation",
        creative: { ...analysisFixture.creative, hook: { ...analysisFixture.creative.hook, observation: text } },
      },
      {
        label: "format observation",
        creative: { ...analysisFixture.creative, format: { ...analysisFixture.creative.format, observation: text } },
      },
      {
        label: "creative reason",
        creative: { ...analysisFixture.creative, whyItWorks: [{ reason: text, sceneIds: [] }] },
      },
      {
        label: "creative scene ID",
        creative: { ...analysisFixture.creative, whyItWorks: [{ reason: "Pacing", sceneIds: [text] }] },
      },
    ].map(({ label, creative }) => ({ label, schema: analysisContentSchema, value: { ...analysisFixture, creative } })),
    {
      label: "brief visual actions",
      schema: briefContentSchema,
      value: {
        ...briefFixture,
        beats: [{ ...briefScene, visualActions: [text] }],
      },
    },
    {
      label: "brief array",
      schema: briefContentSchema,
      value: {
        ...briefFixture,
        beats: [
          {
            ...briefScene,
            talkingPoints: [
              {
                segments: [
                  { kind: "direction", text },
                  { kind: "line", text },
                ],
              },
            ],
          },
        ],
      },
    },
    { label: "adaptation tone", schema: adaptationOptionsSchema, value: { closeness: "close", tone: text } },
    { label: "adaptation offer", schema: adaptationOptionsSchema, value: { closeness: "close", offer: text } },
    { label: "generation ad code", schema: briefGenerationOptionsSchema, value: { closeness: "close", adCode: text } },
    {
      label: "generation creator type",
      schema: briefGenerationOptionsSchema,
      value: { closeness: "close", creatorType: text },
    },
  ]) {
    const result = schema.safeParse(value);
    expect.soft(result.success, label).toBe(accepted);
    if (result.success) expect.soft(result.data, label).toEqual(value);
    else
      expect
        .soft(result.error.issues, label)
        .toEqual(expect.arrayContaining([expect.objectContaining({ message: "Remove unsupported characters" })]));
  }
});

it("keeps empty analysis descriptions and permits direction-only brief points", () => {
  const scene = analysisFixture.scenes[0];
  const briefScene = briefFixture.beats[0];
  if (!scene || !briefScene) throw new Error("Expected fixture scenes");
  const emptyDescriptions = { dialogue: "", visualDescription: "", framing: "", action: "", editingNotes: "" };
  expect(
    analysisContentSchema.safeParse({
      ...analysisFixture,
      scenes: [{ ...scene, ...emptyDescriptions }],
    }).success,
  ).toBe(true);
  expect(
    briefContentSchema.safeParse({
      ...briefFixture,
      beats: [
        {
          ...briefScene,
          talkingPoints: [
            {
              segments: [{ kind: "direction", text: "Give context." }],
            },
          ],
        },
      ],
    }).success,
  ).toBe(true);
});

const versionInputs = [
  {
    kind: "analysis",
    schema: analysisVersionInputSchema,
    value: {
      schemaVersion: 2,
      origin: "ai",
      content: analysisFixture,
      modelId: "sample-model",
      promptVersion: "1",
      settings: {},
    },
  },
  {
    kind: "brief",
    schema: briefVersionInputSchema,
    value: {
      schemaVersion: 3,
      origin: "ai",
      content: briefFixture,
      modelId: "sample-model",
      promptVersion: "1",
      settings: {},
      analysisVersionId: "62bd599a-a793-434b-bd24-43dcff65a427",
      productVersionId: "2140be25-8fd3-483c-8a81-39dff6028bfc",
      options: { closeness: "close" },
    },
  },
];

it.each(versionInputs)("requires model details only for AI $kind versions", ({ schema, value }) => {
  expect(schema.parse(value)).toEqual(value);
  for (const field of ["modelId", "promptVersion", "settings"]) {
    expect.soft(schema.safeParse({ ...value, [field]: null }).success, field).toBe(false);
  }
  for (const origin of ["user_edit", "fixture"]) {
    const withoutDetails = { ...value, origin, modelId: null, promptVersion: null, settings: null };
    expect(schema.parse(withoutDetails)).toEqual(withoutDetails);
  }
});

it.each(versionInputs)(
  "validates $kind version metadata strings and nested settings keys and values",
  ({ schema, value }) => {
    for (const { label, text, accepted } of textCases) {
      for (const metadata of [
        { modelId: text },
        { promptVersion: text },
        { settings: { nested: [{ value: text }] } },
        { settings: { nested: [{ [text]: true }] } },
        { settings: { [text]: [1, null, false] } },
      ]) {
        const result = schema.safeParse({ ...value, ...metadata });
        expect.soft(result.success, `${label}: ${JSON.stringify(metadata)}`).toBe(accepted);
        if (result.success) expect.soft(result.data).toMatchObject(metadata);
      }
    }
  },
);

it.each(versionInputs)("rejects non-JSON $kind settings", ({ schema, value }) => {
  for (const settings of [{ nested: [undefined] }, { nested: { value: undefined } }, { nested: new Date(0) }]) {
    expect.soft(schema.safeParse({ ...value, settings }).success).toBe(false);
  }
});

it.each(textCases)("validates source text and job idempotency keys: $label", ({ text, accepted }) => {
  for (const value of [{ title: text }, { title: "Reference", sourceUrl: `https://example.com/${text}` }]) {
    const result = sourceVideoInputSchema.safeParse(value);
    expect.soft(result.success).toBe(accepted);
    if (!accepted && !result.success)
      expect
        .soft(result.error.issues)
        .toEqual(expect.arrayContaining([expect.objectContaining({ message: "Remove unsupported characters" })]));
  }
  for (const request of [
    { kind: "analyze_reference", sourceVideoId: "62bd599a-a793-434b-bd24-43dcff65a427" },
    {
      kind: "generate_brief",
      analysisVersionId: "62bd599a-a793-434b-bd24-43dcff65a427",
      productVersionId: "2140be25-8fd3-483c-8a81-39dff6028bfc",
    },
    { kind: "export_brief", briefVersionId: "10d5a2eb-a5a6-4ba9-8a2d-bb196b3eaf10" },
  ]) {
    expect.soft(jobInputSchema.safeParse({ ...request, idempotencyKey: text }).success, request.kind).toBe(accepted);
  }
});

it("rejects invalid shapes, duplicate identities, and unknown schema versions", () => {
  expect(productProfileSchema.safeParse({ ...productFixture, productUrl: "invalid" }).success).toBe(false);
  expect(
    productProfileSchema.safeParse({ ...productFixture, claims: [productFixture.claims[0], productFixture.claims[0]] })
      .success,
  ).toBe(false);
  expect(analysisContentSchema.safeParse({ ...analysisFixture, durationMs: 1.5 }).success).toBe(false);
  expect(
    analysisContentSchema.safeParse({
      ...analysisFixture,
      scenes: [analysisFixture.scenes[0], analysisFixture.scenes[0]],
    }).success,
  ).toBe(false);
  expect(
    briefContentSchema.safeParse({ ...briefFixture, beats: [{ ...briefFixture.beats[0], startMs: -1 }] }).success,
  ).toBe(false);
  expect(adaptationOptionsSchema.safeParse({ closeness: "invented" }).success).toBe(false);
  expect(() => parseVersionContent("product", 99, productFixture)).toThrow("Unsupported product schema version 99");
  expect(() => parseVersionContent("analysis", 1, {})).toThrow();
});

it.each([
  ["javascript:alert(1)", false],
  ["data:text/html,x", false],
  ["https://example.com/reference", true],
  ["http://example.com/reference", true],
])("limits reference and product URLs to HTTP(S): %s", (url, accepted) => {
  expect(sourceVideoInputSchema.safeParse({ title: "Reference", sourceUrl: url }).success).toBe(accepted);
  expect(productProfileSchema.safeParse({ ...productFixture, productUrl: url }).success).toBe(accepted);
});

it("enforces ordered, non-overlapping scenes and bounded transcript and caption timing", () => {
  const scene = analysisFixture.scenes[0]!;
  expect(checkAnalysisTiming(analysisFixture)).toEqual([]);
  expect(
    checkAnalysisTiming({ ...analysisFixture, scenes: [scene, { ...scene, id: "later", startMs: 4000 }] }),
  ).toContain("Invalid timing for scene later");
  expect(checkAnalysisTiming({ ...analysisFixture, scenes: [{ ...scene, startMs: 6000, endMs: 7000 }] })).toContain(
    "Invalid timing for scene opening",
  );
  expect(
    checkAnalysisTiming({ ...analysisFixture, transcript: [{ startMs: 3000, endMs: 2000, text: "Backwards" }] }),
  ).toContain("Invalid transcript timing");
  expect(
    checkAnalysisTiming({ ...analysisFixture, transcript: [{ startMs: 0, endMs: 6000, text: "Too long" }] }),
  ).toContain("Invalid transcript timing");
  expect(
    checkAnalysisTiming({
      ...analysisFixture,
      scenes: [{ ...scene, onScreenText: [{ text: "Late", startMs: 6000 }] }],
    }),
  ).toContain("Invalid caption timing for scene opening");
});

it("grounds briefs in the selected analysis scenes and confirmed product claims", () => {
  expect(checkBriefReferences(briefFixture, analysisFixture, productFixture)).toEqual([]);
  expect(
    checkBriefReferences(
      {
        ...briefFixture,
        beats: [{ ...briefFixture.beats[0]!, sourceSceneIds: ["missing"], supportingClaimIds: ["invented"] }],
      },
      analysisFixture,
      productFixture,
    ),
  ).toEqual(["Unknown source scene missing", "Unknown supporting claim invented"]);
});

it("requires both generation snapshots and pairs a regeneration target with its base", () => {
  const request = {
    kind: "generate_brief",
    analysisVersionId: "62bd599a-a793-434b-bd24-43dcff65a427",
    productVersionId: "2140be25-8fd3-483c-8a81-39dff6028bfc",
    idempotencyKey: "generation",
  };
  expect(jobInputSchema.parse(request)).toEqual(request);
  const target = {
    briefId: "10d5a2eb-a5a6-4ba9-8a2d-bb196b3eaf10",
    briefVersionId: "f5892a09-5b65-4f1e-8c11-bb3a890f1182",
  };
  expect(jobInputSchema.parse({ ...request, ...target })).toMatchObject(target);
  expect(jobInputSchema.safeParse({ ...request, briefId: target.briefId }).success).toBe(false);
  expect(jobInputSchema.safeParse({ ...request, briefVersionId: target.briefVersionId }).success).toBe(false);
  expect(
    jobInputSchema.safeParse({
      kind: "generate_brief",
      briefId: "10d5a2eb-a5a6-4ba9-8a2d-bb196b3eaf10",
      idempotencyKey: "old-subject",
    }).success,
  ).toBe(false);
  expect(jobInputSchema.safeParse({ ...request, analysisVersionId: undefined }).success).toBe(false);
  expect(jobInputSchema.safeParse({ ...request, productVersionId: undefined }).success).toBe(false);
});

it("requires v2 creative content for new analysis versions and workflow completions", () => {
  const value = {
    schemaVersion: 2,
    origin: "fixture",
    modelId: null,
    promptVersion: null,
    settings: null,
    content: analysisFixture,
  };
  const { creative: _creative, ...withoutCreative } = analysisFixture;
  const withoutRoles = { ...analysisFixture, scenes: analysisFixture.scenes.map(({ role: _role, ...scene }) => scene) };
  for (const schema of [analysisVersionInputSchema, analysisCompletionInputSchema]) {
    expect(schema.safeParse(value).success).toBe(true);
    expect(schema.safeParse({ ...value, schemaVersion: 1 }).success).toBe(false);
    expect(schema.safeParse({ ...value, content: withoutCreative }).success).toBe(false);
    expect(schema.safeParse({ ...value, content: withoutRoles }).success).toBe(false);
  }
});

it("requires distinct secondary hook types, excluding the primary, and allows a visual hook", () => {
  const creative = analysisFixture.creative;
  for (const secondaryTypes of [["question", "question"], ["instant_demo"], ["question", "storytime", "bold_claim"]]) {
    expect(
      analysisContentSchema.safeParse({
        ...analysisFixture,
        creative: { ...creative, hook: { ...creative.hook, secondaryTypes } },
      }).success,
    ).toBe(false);
  }
  expect(
    analysisContentSchema.safeParse({
      ...analysisFixture,
      creative: { ...creative, hook: { ...creative.hook, line: "", secondaryTypes: ["question", "curiosity_gap"] } },
    }).success,
  ).toBe(true);
});
