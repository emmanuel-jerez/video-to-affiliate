import { expect, it } from "vitest";
import {
  analysisContentSchema,
  briefContentV3Schema,
  checkAnalysisTiming,
  checkBriefReferences,
  parseVersionContent,
  type AnalysisContent,
  type ProductProfile,
} from "../app/domain/contracts";
import {
  buildSampleBrief,
  sampleBriefFor,
  sampleAnalysis,
  sampleProduct,
  sampleProductV2,
} from "../app/domain/fixtures";
import { sceneRoles } from "../app/domain/creative-values";

it("provides a timed analysis and grounded v2 briefs for sparse products", () => {
  expect(analysisContentSchema.safeParse(sampleAnalysis).success).toBe(true);
  expect(checkAnalysisTiming(sampleAnalysis)).toEqual([]);
  const sparse = { ...sampleProductV2, name: "Travel pouch", claims: [], callToAction: undefined, offer: undefined };
  for (const product of [sampleProductV2, sparse]) {
    const brief = buildSampleBrief(sampleAnalysis, product);
    expect(briefContentV3Schema.safeParse(brief).success).toBe(true);
    expect(checkBriefReferences(brief, sampleAnalysis, product)).toEqual([]);
    expect(brief.beats).toHaveLength(6);
    expect(brief.beats[0]).toMatchObject({ startMs: 0, endMs: 3000 });
    expect(brief.beats.at(-1)).toMatchObject({ startMs: 27000, endMs: 31000 });
    expect(brief.overview.product).toBe(product.name);
    expect(brief.overview.concept).toContain("development template, not AI output");
    expect(JSON.stringify(brief)).not.toMatch(/patch|jar|ten.minutes/i);
    if (!product.claims.length) expect(brief.beats.flatMap((beat) => beat.supportingClaimIds)).toEqual([]);
  }
});

it("recognizes original, mapped v1 and new v2 sample products with reordered JSON keys", () => {
  const shuffledAnalysis = structuredClone(sampleAnalysis);
  const shuffledProduct = structuredClone(sampleProductV2);
  for (const value of [
    shuffledAnalysis,
    shuffledAnalysis.creative.hook,
    shuffledAnalysis.scenes[0]!,
    shuffledProduct,
    shuffledProduct.claims[0]!,
  ]) {
    for (const key of Object.keys(value).reverse()) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
      Reflect.deleteProperty(value, key);
      Object.defineProperty(value, key, descriptor);
    }
  }
  for (const product of [
    sampleProduct,
    parseVersionContent("product", 1, sampleProduct),
    sampleProductV2,
    shuffledProduct,
  ]) {
    const brief = sampleBriefFor(shuffledAnalysis, product);
    expect(briefContentV3Schema.safeParse(brief).success).toBe(true);
    expect(checkBriefReferences(brief, sampleAnalysis, product)).toEqual([]);
    expect(brief.beats[0]?.talkingPoints[0]?.segments[0]?.text).toContain(
      "Say your age in your own words within the first 3 seconds",
    );
    expect(brief.beats[1]?.talkingPoints[0]?.segments.some((segment) => segment.kind === "line")).toBe(false);
    expect(brief.beats[2]?.talkingPoints[0]?.segments.find((segment) => segment.kind === "line")?.text).toBe(
      "This goes on first, before makeup.",
    );
    expect(brief.beats[3]?.visualActions.join(" ")).toContain("Wipe off the concealer");
    expect(brief.beats[4]?.supportingClaimIds).toEqual(["claim-1", "claim-3"]);
    expect(brief.beats[4]?.talkingPoints[0]?.segments[0]?.text).toContain("results may vary");
  }
  for (const [analysis, product] of [
    [{ ...sampleAnalysis, reviewNotes: ["Edited"] }, sampleProductV2],
    [sampleAnalysis, { ...sampleProductV2, mustAvoid: ["Edited guidance"] }],
    [sampleAnalysis, { ...sampleProductV2, briefAngles: [{ name: "Edited", description: "Different angle" }] }],
  ] satisfies Array<[AnalysisContent, ProductProfile]>) {
    expect(sampleBriefFor(analysis, product).overview.concept).toContain("It doesn't follow the product's brief rules");
  }
});

it.each(sceneRoles)(
  "adapts the %s role independently of its index without copying reference product directions",
  (role) => {
    const analysis = {
      ...sampleAnalysis,
      scenes: sampleAnalysis.scenes.map((scene, index) =>
        index === 2 ? { ...scene, role, framing: "A jar of patches", editingNotes: "Reveal patches" } : scene,
      ),
    };
    const beat = buildSampleBrief(analysis, sampleProductV2).beats[2]!;
    const point = beat.talkingPoints[0]!.segments[0]!.text;
    switch (role) {
      case "hook":
        expect(point).toContain("reason to look closer");
        break;
      case "problem":
        expect(point).toContain("use case before the reveal");
        break;
      case "product_intro":
        expect(point).toContain("supplied description");
        break;
      case "demo":
        expect(point).toContain("in use");
        break;
      case "result":
        expect(point).toContain("Describe the result");
        break;
      case "proof":
        expect(point).toContain("Keep its qualifiers");
        break;
      case "offer":
      case "call_to_action":
        expect(point).toContain("Beauty Co.'s site");
        break;
      case "other":
        expect(point).toContain("supplied description for context");
        break;
      default:
        throw role satisfies never;
    }
    expect(beat.supportingClaimIds).toEqual(["demo", "result", "proof"].includes(role) ? ["claim-1"] : []);
    expect(JSON.stringify(beat)).not.toMatch(/patch|jar/i);
  },
);

it("falls back to scene order for legacy analyses without inventing timing", () => {
  const analysis = {
    ...sampleAnalysis,
    creative: null,
    scenes: sampleAnalysis.scenes.map((scene) => ({ ...scene, role: null })),
  };
  const brief = buildSampleBrief(analysis, sampleProductV2);
  expect(brief.beats.map((beat) => beat.label)).toEqual([
    "Hook",
    "Problem",
    "Product intro",
    "Demo",
    "Demo",
    "Call to action",
  ]);
  expect(brief.beats[3]).toMatchObject({ startMs: 12000, endMs: 20000, supportingClaimIds: ["claim-1"] });
});
