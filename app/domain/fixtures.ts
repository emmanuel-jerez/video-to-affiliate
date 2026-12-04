import { isDeepStrictEqual } from "node:util";
import type {
  AnalysisContent,
  AnalysisContentV2,
  BriefContentV3,
  BriefGenerationOptions,
  ProductProfile,
  ProductProfileV1,
} from "./contracts";
import { sceneRoleLabels, type SceneRole } from "./creative-values";

export const sampleProduct: ProductProfileV1 = {
  name: "Instant Lift Eye Gel",
  brand: "Beauty Co.",
  category: "Eye care",
  description: "A clear under-eye gel that dries to a temporary tightening, smoothing look.",
  productUrl: "https://beautyco.example/products/instant-lift-eye-gel",
  imageRefs: [],
  audience:
    "Women 45 to 65 noticing under-eye bags, crow's feet, fine lines, 11 lines or hooded lids as their skin loses elasticity with age",
  useCases: [
    "Smoothing the look of under-eye bags before work, an event or photos",
    "Morning and evening step on clean, dry skin, before moisturizer and makeup",
  ],
  features: [
    "Clear gel; let it dry for at least 5 minutes before makeup",
    "Key ingredients: Arctic Microalgae, Chestnut Extract and MaxLift3 Biotech™",
    "0.34 fl oz (10 ml)",
  ],
  claims: [
    {
      id: "claim-1",
      text: "Tightens the look of sagging skin and reduces the appearance of under-eye bags",
      source: "Beauty Co. product page, retrieved 2026-10-15",
    },
    {
      id: "claim-2",
      text: "Clinically tested formula visibly smooths fine lines around the eyes and on the forehead in as little as 5 minutes",
      source: "Beauty Co. product page, retrieved 2026-10-15; the page doesn't say what the clinical test measured",
    },
    {
      id: "claim-3",
      text: "Visible results in as little as 5 minutes, with a lifting, tightening and smoothing appearance as it dries",
      source: "Beauty Co. product FAQ, retrieved 2026-10-15",
    },
    {
      id: "claim-4",
      text: "With continued use, helps improve the appearance of crow's feet, eye bags, fine lines, puffiness, dark circles and wrinkles",
      source: "Beauty Co. product FAQ, retrieved 2026-10-15",
    },
    {
      id: "claim-5",
      text: "Lifting, tightening and smoothing effect designed to last up to 8 hours",
      source: "Beauty Co. product FAQ, retrieved 2026-10-15",
    },
    { id: "claim-6", text: "Designed to dry clear", source: "Beauty Co. product FAQ, retrieved 2026-10-15" },
    {
      id: "claim-7",
      text: "Visibly smooths the look of the 11 lines between the brows",
      source: "Area approved by Kai Morgan on 2026-10-16; wording not yet reviewed; not on the product page",
    },
    {
      id: "claim-8",
      text: "Visibly tightens the look of hooded lids",
      source: "Area approved by Kai Morgan on 2026-10-16; wording not yet reviewed; not on the product page",
    },
  ],
  offer: "60-Day Money-Back Guarantee",
  callToAction: "Find the Instant Lift Eye Gel at the link below, on Beauty Co.'s site",
  tone: "Candid, older-sister advice; authentic and problem-solving. Let the same-light result do the talking.",
  mustSay: [
    "Say your age within the first 3 seconds",
    "Use a tiny, grain-of-rice amount under each eye",
    "Stay expressionless for the full 5 minutes while it dries",
    "Results may vary",
  ],
  mustAvoid: [
    "Framing under-eye bags or lines as tiredness, lack of sleep or fatigue; they come from natural aging and lost elasticity",
    "Calling the results permanent; the effect fades without daily use",
    "Medical claims, such as treating, curing or removing eye bags",
    "Physical or structural claims, such as repairing or physically tightening skin; describe only how skin looks",
    "Sales, discounts, promo codes, limited-time offers or stock urgency; the 60-day money-back guarantee is fine",
    "Smiling, squinting or raising the brows in shots that show the face; it changes the skin and ruins the before-and-after contrast",
    "Applying a thick layer on camera; too much product can dry to a white residue",
    "Beauty filters or retouching on before or after shots",
  ],
};

export const sampleAnalysis: AnalysisContentV2 = {
  durationMs: 31000,
  transcript: [
    { startMs: 0, endMs: 3000, text: "If your under-eyes look this tired at 7 a.m., watch this." },
    { startMs: 3000, endMs: 8000, text: "Concealer just sits in the lines and makes it worse." },
    { startMs: 8000, endMs: 12000, text: "So I started using these instead." },
    { startMs: 12000, endMs: 20000, text: "One on each eye, ten minutes, while I make my coffee." },
    { startMs: 20000, endMs: 27000, text: "Look at the difference. Same light, no filter." },
    { startMs: 27000, endMs: 31000, text: "They're linked below. Grab them before they sell out again." },
  ],
  scenes: [
    {
      id: "hook",
      role: "hook",
      startMs: 0,
      endMs: 3000,
      dialogue: "If your under-eyes look this tired at 7 a.m., watch this.",
      onScreenText: [{ text: "Puffy eyes? Watch this", startMs: 0, endMs: 3000 }],
      visualDescription: "The creator's face fills the frame in harsh bathroom light; puffy under-eyes are visible.",
      framing: "Front-camera selfie close-up",
      action: "Lean toward the lens and point at both under-eyes.",
      editingNotes: "No intro; the first word lands on the first frame.",
      interpretation:
        "Naming a specific, visible problem in the first second may make viewers who have it stop scrolling.",
      referenceFrameArtifactIds: [],
      uncertain: false,
    },
    {
      id: "problem",
      role: "problem",
      startMs: 3000,
      endMs: 8000,
      dialogue: "Concealer just sits in the lines and makes it worse.",
      onScreenText: [{ text: "Concealer = worse" }],
      visualDescription: "Concealer creases under one eye.",
      framing: "Extreme close-up of one under-eye",
      action: "Dab concealer under one eye, then squint so it creases.",
      editingNotes: "Quick punch-in on the crease.",
      referenceFrameArtifactIds: [],
      uncertain: false,
    },
    {
      id: "product_intro",
      role: "product_intro",
      startMs: 8000,
      endMs: 12000,
      dialogue: "So I started using these instead.",
      onScreenText: [{ text: "My 7 a.m. fix" }],
      visualDescription: "The creator holds a jar of gel under-eye patches up to the camera.",
      framing: "Medium close-up, product held beside the face",
      action: "Open the jar and lift out one patch with the spatula.",
      editingNotes: "Cut on the jar opening.",
      referenceFrameArtifactIds: [],
      uncertain: true,
      notes: "Sample uncertainty: the jar's label is unreadable in the footage, so the product is unnamed.",
    },
    {
      id: "demo",
      role: "demo",
      startMs: 12000,
      endMs: 20000,
      dialogue: "One on each eye, ten minutes, while I make my coffee.",
      onScreenText: [{ text: "10 minutes later", startMs: 17000, endMs: 20000 }],
      visualDescription:
        "Patches go on under both eyes; the creator walks to the kitchen while a timer overlay counts down.",
      framing: "Selfie close-up, then a handheld medium shot in the kitchen",
      action: "Press each patch on, make coffee, then peel the patches off.",
      editingNotes: "Jump cuts every one to two seconds; the on-screen timer bridges the wait.",
      interpretation:
        "The timer may compress a ten-minute wait into a few seconds without losing the sense of time passing.",
      referenceFrameArtifactIds: [],
      uncertain: false,
    },
    {
      id: "result",
      role: "result",
      startMs: 20000,
      endMs: 27000,
      dialogue: "Look at the difference. Same light, no filter.",
      onScreenText: [{ text: "Same light. No filter." }],
      visualDescription:
        "Back in the same bathroom light, the under-eyes look smoother; the creator turns their head from side to side.",
      framing: "Same front-camera selfie close-up as the hook",
      action: "Turn the head slowly left and right toward the light.",
      editingNotes: "Match the hook's framing exactly so the comparison is direct.",
      interpretation:
        "Repeating the hook's framing and light may make the change easy to judge and hard to dismiss as editing.",
      referenceFrameArtifactIds: [],
      uncertain: false,
    },
    {
      id: "cta",
      role: "call_to_action",
      startMs: 27000,
      endMs: 31000,
      dialogue: "They're linked below. Grab them before they sell out again.",
      onScreenText: [{ text: "Linked below" }],
      visualDescription: "The creator holds the jar next to their face and smiles.",
      framing: "Medium close-up",
      action: "Hold the jar to the camera and point down toward the link.",
      editingNotes: "Hold the last frame for one second.",
      referenceFrameArtifactIds: [],
      uncertain: false,
    },
  ],
  creative: {
    hook: {
      type: "audience_callout",
      secondaryTypes: ["curiosity_gap"],
      line: "If your under-eyes look this tired at 7 a.m., watch this.",
      observation: "The creator names a specific problem from the first frame and points at it on their own face.",
    },
    format: {
      type: "problem_solution",
      style: "talking_head",
      observation:
        "Problem, product, demo and result in 31 seconds, with the before and after on the same front-camera selfie shot, where the creator talks straight to the viewer.",
    },
    whyItWorks: [
      {
        reason: "Naming a specific, visible problem first lets viewers who have it recognize themselves at once.",
        sceneIds: ["hook"],
      },
      {
        reason: "Showing concealer making things worse sets the product up as the alternative, not one more step.",
        sceneIds: ["problem", "product_intro"],
      },
      {
        reason:
          "The timer turns a ten-minute wait into a few seconds, so the demo stays fast without hiding how long it takes.",
        sceneIds: ["demo"],
      },
      {
        reason: "The result repeats the hook's framing and light, so the change is easy to judge and hard to dismiss.",
        sceneIds: ["hook", "result"],
      },
      {
        reason:
          "At 31 seconds, the video reaches its same-light result by the 20-second mark, leaving little time to scroll away before the payoff.",
        sceneIds: [],
      },
    ],
  },
  reviewNotes: ["Sample data — hand-written for development, not AI output. No video was uploaded or analyzed."],
};
export const sampleProductV2: ProductProfile = {
  ...sampleProduct,
  briefAngles: [
    {
      name: "Needle-free / med-spa",
      description: "Pain-free topical alternative to clinic procedures, fillers or injections",
    },
    { name: "Concealer / canvas prep", description: "Makeup settles into fine lines; the gel preps the surface first" },
    {
      name: '"Only hydrates" / skincare skeptic',
      description: "Eye creams that only moisturize but don't visibly firm or deflate bags",
    },
    {
      name: "Physical contrast / aging milestone",
      description: "Contrast between aging under-eyes and the rest of the face, or a 45–65 age milestone",
    },
  ],
};

function templatePoint(role: SceneRole, product: ProductProfileV1, callToAction: string): string {
  const fact = product.claims[0]?.text ?? product.features[0] ?? product.description;
  switch (role) {
    case "hook":
      return `Introduce ${product.name} in your own words. Give the viewer a reason to look closer.`;
    case "problem":
      return `Describe where you would use ${product.name}. Explain the supplied use case before the reveal.`;
    case "product_intro":
      return `Introduce ${product.name}. Explain what the product is using the supplied description.`;
    case "demo":
      return `Demonstrate ${product.name} in use. Describe only this supplied fact: ${fact}`;
    case "result":
      return `Describe the result only as supported by this supplied fact: ${fact}`;
    case "proof":
      return `Present this supplied fact about ${product.name}. Keep its qualifiers: ${fact}`;
    case "offer":
    case "call_to_action":
      return `Direct viewers to the supplied next step. Say in your own words: ${callToAction}`;
    case "other":
      return `Introduce ${product.name}. Use the supplied description for context: ${product.description}`;
    default:
      throw role satisfies never;
  }
}

export function buildSampleBrief(
  analysis: AnalysisContent,
  product: ProductProfileV1,
  options?: BriefGenerationOptions,
): BriefContentV3 {
  const callToAction = product.callToAction ?? `Explore ${product.name}`;
  const setting = product.useCases[0]
    ? `Stage the supplied use case: ${product.useCases[0]}.`
    : "Use a plain tabletop setting.";
  return {
    conceptName: `Sample adaptation for ${product.name}`,
    overview: {
      product: product.name,
      concept:
        "Generic development template, not AI output. It doesn't follow the product's brief rules; only the unedited sample product with the sample reference gets the hand-written sample brief.",
      angle: {
        name: "Product introduction",
        reason:
          "Development template follows the source scene roles; a suitable product angle still needs human review.",
      },
    },
    videoType: "Reference adaptation",
    scriptSummary: "follow the reference scene order",
    adCode: options?.adCode ?? "",
    creatorType: options?.creatorType ?? "",
    offer: options?.offer ?? "",
    hookOptions: [],
    preFilming: [setting, ...product.mustSay],
    beats: analysis.scenes.map((scene, index) => {
      const role =
        scene.role ??
        (index === 0
          ? "hook"
          : index === analysis.scenes.length - 1
            ? "call_to_action"
            : index === 1
              ? "problem"
              : index === 2
                ? "product_intro"
                : "demo");
      const citesClaim = role === "demo" || role === "result" || role === "proof";
      return {
        id: `adapted-${index + 1}`,
        label: sceneRoleLabels[role],
        startMs: scene.startMs,
        endMs: scene.endMs,
        sourceSceneIds: [scene.id],
        visualActions: [
          setting,
          role === "hook" || role === "problem"
            ? "Steady close-up of the setting. Keep the product off camera until the reveal."
            : `Steady close-up of ${product.name}. Keep its label visible.`,
        ],
        talkingPoints: [{ segments: [{ kind: "direction", text: templatePoint(role, product, callToAction) }] }],
        rules: [],
        supportingClaimIds: citesClaim && product.claims[0] ? [product.claims[0].id] : [],
      };
    }),
    reviewNotes: [
      "Sample data — generic development template, not AI output. Review the product's brief rules before use.",
    ],
  };
}

export function isSampleBriefPair(analysis: AnalysisContent, product: ProductProfileV1): boolean {
  const matchesProduct =
    isDeepStrictEqual(product, sampleProduct) ||
    isDeepStrictEqual(product, { ...sampleProduct, briefAngles: [] }) ||
    isDeepStrictEqual(product, sampleProductV2);
  return isDeepStrictEqual(analysis, sampleAnalysis) && matchesProduct;
}

export function sampleBriefFor(
  analysis: AnalysisContent,
  product: ProductProfileV1,
  options?: BriefGenerationOptions,
): BriefContentV3 {
  if (!isSampleBriefPair(analysis, product)) return buildSampleBrief(analysis, product, options);
  const directions = [
    {
      label: "The Hook & Setup",
      visualActions: [
        "Front-camera selfie close-up in plain bathroom light. Lean toward the lens and point at both bare under-eyes. Keep your face relaxed and neutral; keep the product off camera.",
      ],
      point:
        "Say your age in your own words within the first 3 seconds. Frame under-eye bags and lines as natural aging and lost elasticity.",
      suggestedLine: "I'm 52. Look at my under-eyes.",
      supportingClaimIds: [],
    },
    {
      label: "The Concealer Problem",
      visualActions: [
        "Extreme close-up of one under-eye. Dab concealer under one eye and turn toward the light so it settles into the lines. Keep your face neutral and the product off camera.",
      ],
      point:
        "Describe what concealer does under your eyes as your skin changes with age. Let the close-up give that observation context.",
      suggestedLine: "",
      supportingClaimIds: [],
    },
    {
      label: "The Product Introduction",
      visualActions: [
        "Medium close-up, product held beside your face. Hold the purple Instant Lift Eye Gel tube with its label facing the lens for at least two seconds. Keep your face neutral.",
      ],
      point:
        "Explain that this is a skincare step on clean, dry skin before makeup. The order matters because the concealer demonstration came first.",
      suggestedLine: "This goes on first, before makeup.",
      supportingClaimIds: [],
    },
    {
      label: "Application & Dry Time",
      visualActions: [
        "Selfie close-up for application, then a medium shot while it dries. Wipe off the concealer and pat the skin dry. Show a grain-of-rice amount on a fingertip; pat from inner to outer corner under one eye, then use a fresh grain-of-rice amount under the other eye. Wait with a still, neutral face.",
      ],
      point:
        "Explain the grain-of-rice amount per eye and that it takes 5 minutes to dry. Stay expressionless for the full 5 minutes so the application can set.",
      suggestedLine: "Just a grain of rice under each eye.",
      supportingClaimIds: [],
    },
    {
      label: "The Same-Light Result",
      visualActions: [
        "Same front-camera close-up and light as the opening shot, after the full 5 minutes. Keep your face completely neutral: no smiling, squinting or raised brows. Turn your head slowly left and right toward the light.",
      ],
      point:
        "Describe how much smoother your under-eyes look and say that results may vary. Use the same framing and light so the appearance comparison is fair.",
      suggestedLine: "Same light, no filter.",
      supportingClaimIds: ["claim-1", "claim-3"],
    },
    {
      label: "Call to Action",
      visualActions: [
        "Medium close-up. Hold the tube beside your face with the label facing the camera, keep your face neutral, and point down to the link to Beauty Co.'s site.",
      ],
      point:
        "Send viewers to Beauty Co.'s site and mention the 60-day money-back guarantee. Give them a clear next step in your own words.",
      suggestedLine: "It's linked below, with a 60-day money-back guarantee.",
      supportingClaimIds: [],
    },
  ];
  return {
    conceptName: "Concealer & Canvas Prep",
    overview: {
      product: product.name,
      concept:
        "An audience callout, the concealer problem, a quick demo and a same-light result, with under-eye bags and lines framed as natural aging.",
      angle: {
        name: "Concealer and canvas prep",
        reason:
          "Because the reference's problem scene shows concealer settling into under-eye lines, show how the gel goes on before makeup. The gel's 5-minute dry replaces the reference's 10-minute wait.",
      },
    },
    videoType: "Talking-Head Video",
    scriptSummary: "concealer problem, demo and same-light result",
    adCode: options?.adCode ?? "",
    creatorType: options?.creatorType ?? "",
    offer: options?.offer ?? "",
    hookOptions: [
      { angle: "Concealer / canvas prep", line: "I'm 52. Look at my under-eyes." },
      { angle: '"Only hydrates" / skincare skeptic', line: "I'm 52. My eye cream only hydrates." },
      { angle: "Physical contrast / aging milestone", line: "I'm 52. Here's how my under-eyes look." },
    ],
    preFilming: [
      `Audience: ${product.audience}`,
      "Lighting & framing: Set an eye-level front-camera close-up in plain bathroom light. Keep the same light and framing for the before and after.",
      "Application setup: Have the gel and concealer ready. Remove the demonstration concealer before applying the gel to clean, dry skin.",
      "Keep your face neutral throughout: no smiling, squinting or raised brows. Expressions change the skin and undermine the before-and-after contrast.",
      "No beauty filters or retouching. Viewers need to judge the authentic same-light appearance comparison.",
      "Use a grain-of-rice amount per eye and stay expressionless for the full 5 minutes. A small amount helps avoid white residue and the full dry time lets the gel set.",
    ],
    beats: directions.map((direction, index) => {
      const source = sampleAnalysis.scenes[index]!;
      return {
        id: `adapted-${index + 1}`,
        label: direction.label,
        startMs: source.startMs,
        endMs: source.endMs,
        sourceSceneIds: [source.id],
        visualActions: direction.visualActions,
        talkingPoints: [
          {
            segments: [
              { kind: "direction", text: direction.point },
              ...(direction.suggestedLine ? [{ kind: "line" as const, text: direction.suggestedLine }] : []),
            ],
          },
        ],
        rules: ["Keep your face neutral: no smiling, squinting or raised brows.", "No beauty filters or retouching."],
        supportingClaimIds: direction.supportingClaimIds,
      };
    }),
    reviewNotes: [
      "Sample data — hand-written for development, not AI output. Product claim wording still needs Kai's review.",
    ],
  };
}
