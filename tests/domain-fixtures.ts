import type { AnalysisContentV2, BriefContentV1, BriefContentV2, ProductProfile } from "../app/domain/contracts";

export const productFixture: ProductProfile = {
  name: "Sample cream",
  brand: "Sample brand",
  category: "Skincare",
  description: "Labeled sample product",
  imageRefs: [],
  audience: "Adults",
  useCases: ["Daily routine"],
  features: ["Light texture"],
  claims: [{ id: "texture", text: "Light texture", source: "Product label" }],
  briefAngles: [],
  mustSay: [],
  mustAvoid: ["Medical claims"],
};
export const analysisFixture: AnalysisContentV2 = {
  durationMs: 5000,
  transcript: [{ startMs: 0, endMs: 4000, text: "Try this routine." }],
  scenes: [
    {
      id: "opening",
      role: "hook",
      startMs: 0,
      endMs: 5000,
      dialogue: "Try this routine.",
      onScreenText: [{ text: "Daily routine", startMs: 1000, endMs: 3000 }],
      visualDescription: "Presenter holds a jar",
      framing: "Medium shot",
      action: "Hold jar",
      editingNotes: "Straight cut",
      interpretation: "Shows the product early",
      referenceFrameArtifactIds: [],
      uncertain: true,
      notes: "Sample observation",
    },
  ],
  creative: {
    hook: {
      type: "instant_demo",
      secondaryTypes: [],
      line: "Try this routine.",
      observation: "The product appears at once.",
    },
    format: { type: "routine", style: "talking_head", observation: "The presenter demonstrates a routine." },
    whyItWorks: [{ reason: "Showing the product early may clarify the subject.", sceneIds: ["opening"] }],
  },
  reviewNotes: ["Fixture, not an AI result"],
};
export const briefV1Fixture: BriefContentV1 = {
  summary: { product: "Sample cream", audience: "Adults" },
  concept: "Daily routine",
  hook: "Try this routine.",
  targetDurationMs: 5000,
  scenes: [
    {
      id: "adapted-opening",
      sourceSceneId: "opening",
      targetDurationMs: 5000,
      dialogue: "A light texture for your routine.",
      filmingInstructions: {
        framing: "Medium shot",
        action: "Hold jar",
        props: ["Jar"],
        productVisibility: "Label faces camera",
      },
      onScreenText: ["Light texture"],
      editingNotes: "Straight cut",
      supportingClaimIds: ["texture"],
    },
  ],
  callToAction: "See the product page",
  checklist: { shots: ["Hold jar"], props: ["Jar"] },
};

export const briefFixture: BriefContentV2 = {
  conceptName: "Daily routine",
  overview: {
    product: "Sample cream",
    audience: "Adults",
    visualConcept: "Daily routine",
    angle: { name: "Daily routine", reason: "The reference demonstrates a routine." },
    format: "Short-form video",
    tone: "Candid",
    hookMechanic: "Try this routine.",
    keyRequirements: [],
  },
  hookOptions: [],
  preFilming: [],
  beats: [
    {
      id: "adapted-opening",
      label: "The Hook",
      startMs: 0,
      endMs: 5000,
      sourceSceneIds: ["opening"],
      visualActions: ["Medium shot. Hold jar with label facing camera."],
      talkingPoints: [
        {
          point: "Introduce the texture. Explain how it fits your routine.",
          suggestedLine: "A light texture for your routine.",
        },
      ],
      supportingClaimIds: ["texture"],
    },
  ],
  nonNegotiables: [],
  callToAction: "See the product page",
  reviewNotes: [],
};

export const briefV3Fixture: import("../app/domain/contracts").BriefContentV3 = {
  conceptName: "Daily routine",
  videoType: "Routine Video",
  scriptSummary: "show the texture, then close",
  overview: {
    product: "Sample cream",
    concept: "Daily routine",
    angle: { name: "Daily routine", reason: "The reference demonstrates a routine." },
  },
  adCode: "",
  creatorType: "",
  offer: "",
  hookOptions: [],
  preFilming: [],
  beats: [
    {
      id: "adapted-opening",
      label: "The Hook",
      startMs: 0,
      endMs: 5000,
      sourceSceneIds: ["opening"],
      visualActions: ["Medium shot. Hold jar with label facing camera."],
      talkingPoints: [
        {
          segments: [
            { kind: "direction", text: "Introduce the texture. Explain how it fits your routine." },
            { kind: "line", text: "A light texture for your routine." },
          ],
        },
      ],
      rules: [],
      supportingClaimIds: ["texture"],
    },
  ],
  reviewNotes: [],
};
