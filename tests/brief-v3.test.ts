import { expect, it } from "vitest";
import { briefContentV3Schema, parseVersionContent } from "../app/domain/contracts";
import { briefCompletionInputSchema, briefVersionInputSchema } from "../app/domain/records";
import { briefV3Fixture, briefFixture, briefV1Fixture } from "./domain-fixtures";

it("reads all brief layouts and accepts only v3 on both write paths", () => {
  expect(briefContentV3Schema.parse(briefV3Fixture)).toEqual(briefV3Fixture);
  expect(parseVersionContent("brief", 3, briefV3Fixture)).toEqual({ ...briefV3Fixture, schemaVersion: 3 });
  expect(parseVersionContent("brief", 2, briefFixture)).toEqual({ ...briefFixture, schemaVersion: 2 });
  expect(parseVersionContent("brief", 1, briefV1Fixture).schemaVersion).toBe(1);
  const input = {
    origin: "fixture",
    modelId: null,
    promptVersion: null,
    settings: null,
    analysisVersionId: "62bd599a-a793-434b-bd24-43dcff65a427",
    productVersionId: "2140be25-8fd3-483c-8a81-39dff6028bfc",
    options: { closeness: "close" },
  };
  for (const schema of [briefVersionInputSchema, briefCompletionInputSchema]) {
    expect(schema.safeParse({ ...input, schemaVersion: 3, content: briefV3Fixture }).success).toBe(true);
    expect(schema.safeParse({ ...input, schemaVersion: 2, content: briefFixture }).success).toBe(false);
    expect(schema.safeParse({ ...input, schemaVersion: 1, content: briefV1Fixture }).success).toBe(false);
  }
});

const beat = briefV3Fixture.beats[0]!;
it.each([
  { label: "no beats", beats: [] },
  { label: "duplicate IDs", beats: [beat, { ...beat, startMs: 5000, endMs: 6000 }] },
  { label: "overlap", beats: [beat, { ...beat, id: "second", startMs: 4999, endMs: 6000 }] },
  { label: "zero duration", beats: [{ ...beat, endMs: 0 }] },
  { label: "fractional time", beats: [{ ...beat, endMs: 1.5 }] },
  { label: "no source scene", beats: [{ ...beat, sourceSceneIds: [] }] },
  { label: "no visual actions", beats: [{ ...beat, visualActions: [] }] },
  { label: "no talking points", beats: [{ ...beat, talkingPoints: [] }] },
  { label: "empty segment text", beats: [{ ...beat, talkingPoints: [{ segments: [{ kind: "line", text: "" }] }] }] },
  { label: "no segments", beats: [{ ...beat, talkingPoints: [{ segments: [] }] }] },
  {
    label: "unknown segment kind",
    beats: [{ ...beat, talkingPoints: [{ segments: [{ kind: "invalid", text: "Hello" }] }] }],
  },
])("rejects $label in v3", ({ beats }) => {
  expect(briefContentV3Schema.safeParse({ ...briefV3Fixture, beats }).success).toBe(false);
});

it.each(["bad\u0000text", "bad\ud800text", "bad\udc00text", "Valid 😀 � \\u0000"])(
  "validates every free-text v3 field for storage: %s",
  (text) => {
    const accepted = text.startsWith("Valid");
    const visit = (value: unknown): unknown[] => {
      if (typeof value === "string") return [text];
      if (Array.isArray(value))
        return value.flatMap((item, index) =>
          visit(item).map((next) => value.map((old, i) => (i === index ? next : old))),
        );
      if (value !== null && typeof value === "object")
        return Object.entries(value)
          .filter(([key]) => key !== "kind")
          .flatMap(([key, field]) => visit(field).map((next) => ({ ...value, [key]: next })));
      return [];
    };
    const content = {
      ...briefV3Fixture,
      preFilming: ["Setup"],
      hookOptions: [{ angle: "Routine", line: "Look closer" }],
      beats: [{ ...beat, rules: ["No filters"] }],
      reviewNotes: ["Review"],
    };
    for (const changed of visit(content)) expect(briefContentV3Schema.safeParse(changed).success).toBe(accepted);
  },
);
