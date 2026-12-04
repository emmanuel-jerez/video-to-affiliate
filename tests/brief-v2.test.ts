import { expect, it } from "vitest";
import { sampleProduct } from "../app/domain/fixtures";

import {
  parseVersionContent,
  briefContentV1Schema,
  briefContentV2Schema,
  checkBriefReferences,
  productProfileV2Schema,
} from "../app/domain/contracts";
import { briefCompletionInputSchema, briefVersionInputSchema, productVersionInputSchema } from "../app/domain/records";
import { analysisFixture, briefFixture, briefV3Fixture, briefV1Fixture, productFixture } from "./domain-fixtures";

it("maps a stored v1 product to a profile with no brief angles", () => {
  expect(parseVersionContent("product", 1, sampleProduct)).toEqual({ ...sampleProduct, briefAngles: [] });
});

it("maps a legacy brief without inventing missing sections or timing", () => {
  expect(briefContentV1Schema.parse(briefV1Fixture)).toEqual(briefV1Fixture);
  const content = parseVersionContent("brief", 1, briefV1Fixture);
  expect(content).toEqual({
    schemaVersion: 1,
    conceptName: null,
    overview: {
      product: "Sample cream",
      audience: "Adults",
      visualConcept: "Daily routine",
      hookMechanic: "Try this routine.",
      angle: null,
      format: null,
      tone: null,
      keyRequirements: null,
    },
    hookOptions: null,
    preFilming: null,
    nonNegotiables: null,
    reviewNotes: null,
    beats: [
      {
        id: "adapted-opening",
        label: "Scene 1",
        startMs: null,
        endMs: null,
        sourceSceneIds: ["opening"],
        visualActions: ["Medium shot", "Hold jar", "Label faces camera"],
        talkingPoints: [{ point: "Hold jar", suggestedLine: "A light texture for your routine." }],
        supportingClaimIds: ["texture"],
      },
    ],
    callToAction: "See the product page",
  });
  const analysis = {
    ...analysisFixture,
    scenes: analysisFixture.scenes.map((scene) => ({ ...scene, role: "proof" as const })),
  };
  // Proof differs from the first scene's positional hook fallback.
  expect(parseVersionContent("brief", 1, briefV1Fixture, analysis).beats[0]?.label).toBe("Proof");
  expect(parseVersionContent("brief", 2, briefFixture)).toEqual({ ...briefFixture, schemaVersion: 2 });
});

const beat = briefFixture.beats[0]!;
it.each([
  { label: "no beats", beats: [] },
  { label: "duplicate IDs", beats: [beat, { ...beat, startMs: 5000, endMs: 6000 }] },
  { label: "overlap", beats: [beat, { ...beat, id: "second", startMs: 4999, endMs: 6000 }] },
  {
    label: "out of order",
    beats: [
      { ...beat, startMs: 5000, endMs: 6000 },
      { ...beat, id: "second" },
    ],
  },
  { label: "zero duration", beats: [{ ...beat, endMs: 0 }] },
  { label: "negative start", beats: [{ ...beat, startMs: -1 }] },
  { label: "fractional time", beats: [{ ...beat, endMs: 1.5 }] },
  { label: "no source scene", beats: [{ ...beat, sourceSceneIds: [] }] },
  { label: "no visual actions", beats: [{ ...beat, visualActions: [] }] },
  { label: "no talking points", beats: [{ ...beat, talkingPoints: [] }] },
])("rejects $label in v2 beats", ({ beats }) => {
  expect(briefContentV2Schema.safeParse({ ...briefFixture, beats }).success).toBe(false);
});

it("accepts adjacent beats, gaps, multiple sources, and empty optional lists and suggested lines", () => {
  const content = {
    ...briefFixture,
    beats: [
      {
        ...beat,
        endMs: 1000,
        sourceSceneIds: ["opening", "other"],
        talkingPoints: [{ point: "Give the creator context.", suggestedLine: "" }],
      },
      { ...beat, id: "adjacent", startMs: 1000, endMs: 2000 },
      { ...beat, id: "gap", startMs: 3000, endMs: 4000 },
    ],
  };
  expect(briefContentV2Schema.parse(content)).toEqual(content);
});

it("checks every source and claim and bounds the beat timeline to the analysis", () => {
  expect(checkBriefReferences(briefFixture, analysisFixture, productFixture)).toEqual([]);
  expect(
    checkBriefReferences(
      {
        ...briefFixture,
        beats: [
          { ...beat, sourceSceneIds: ["opening", "missing"], supportingClaimIds: ["texture", "invented"], endMs: 5001 },
        ],
      },
      analysisFixture,
      productFixture,
    ),
  ).toEqual([
    "Unknown source scene missing",
    "Unknown supporting claim invented",
    "Invalid timing for beat adapted-opening",
  ]);
});

it("writes only product v2 and brief v3 for direct appends and workflow completions", () => {
  const product = { schemaVersion: 2, origin: "fixture", content: productFixture };
  expect(productVersionInputSchema.parse(product)).toEqual(product);
  expect(parseVersionContent("product", 2, productFixture)).toEqual(productFixture);
  expect(productVersionInputSchema.safeParse({ ...product, schemaVersion: 1 }).success).toBe(false);
  expect(productVersionInputSchema.safeParse({ ...product, content: sampleProduct }).success).toBe(false);
  const brief = {
    schemaVersion: 3,
    origin: "fixture",
    modelId: null,
    promptVersion: null,
    settings: null,
    content: briefV3Fixture,
    analysisVersionId: "62bd599a-a793-434b-bd24-43dcff65a427",
    productVersionId: "2140be25-8fd3-483c-8a81-39dff6028bfc",
    options: { closeness: "close" },
  };
  for (const schema of [briefVersionInputSchema, briefCompletionInputSchema]) {
    expect(schema.parse(brief)).toEqual(brief);
    expect(schema.safeParse({ ...brief, schemaVersion: 1, content: briefV1Fixture }).success).toBe(false);
    expect(schema.safeParse({ ...brief, content: briefV1Fixture }).success).toBe(false);
    expect(schema.safeParse({ ...brief, content: parseVersionContent("brief", 1, briefV1Fixture) }).success).toBe(
      false,
    );
  }
});

it.each(["bad\u0000text", "bad\ud800text", "bad\udc00text", "Valid 😀 � \\u0000"])(
  "validates every new text field for storage: %s",
  (text) => {
    const accepted = text.startsWith("Valid");
    for (const field of ["conceptName", "callToAction"]) {
      expect.soft(briefContentV2Schema.safeParse({ ...briefFixture, [field]: text }).success, field).toBe(accepted);
    }
    for (const field of ["product", "visualConcept", "format", "audience", "tone", "hookMechanic"]) {
      expect
        .soft(
          briefContentV2Schema.safeParse({ ...briefFixture, overview: { ...briefFixture.overview, [field]: text } })
            .success,
          field,
        )
        .toBe(accepted);
    }
    for (const field of ["name", "reason"]) {
      expect
        .soft(
          briefContentV2Schema.safeParse({
            ...briefFixture,
            overview: { ...briefFixture.overview, angle: { ...briefFixture.overview.angle, [field]: text } },
          }).success,
          `angle.${field}`,
        )
        .toBe(accepted);
    }
    for (const content of [
      { ...briefFixture, overview: { ...briefFixture.overview, keyRequirements: [text] } },
      { ...briefFixture, hookOptions: [{ angle: text, line: "A hook." }] },
      { ...briefFixture, hookOptions: [{ angle: "Routine", line: text }] },
      { ...briefFixture, preFilming: [{ title: text, detail: "Set up lighting." }] },
      { ...briefFixture, preFilming: [{ title: "Lighting", detail: text }] },
      { ...briefFixture, nonNegotiables: [{ rule: text, reason: "So the viewer can judge the result." }] },
      { ...briefFixture, nonNegotiables: [{ rule: "Keep the light consistent.", reason: text }] },
      { ...briefFixture, reviewNotes: [text] },
      ...["id", "label"].map((field) => ({ ...briefFixture, beats: [{ ...beat, [field]: text }] })),
      ...["sourceSceneIds", "visualActions", "supportingClaimIds"].map((field) => ({
        ...briefFixture,
        beats: [{ ...beat, [field]: [text] }],
      })),
      { ...briefFixture, beats: [{ ...beat, talkingPoints: [{ point: text, suggestedLine: "" }] }] },
      { ...briefFixture, beats: [{ ...beat, talkingPoints: [{ point: "Give context.", suggestedLine: text }] }] },
    ])
      expect(briefContentV2Schema.safeParse(content).success).toBe(accepted);
    for (const angle of [
      { name: text, description: "Daily use" },
      { name: "Routine", description: text },
    ]) {
      expect(productProfileV2Schema.safeParse({ ...productFixture, briefAngles: [angle] }).success).toBe(accepted);
    }
  },
);
