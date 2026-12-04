export const sceneRoles = [
  "hook",
  "problem",
  "product_intro",
  "demo",
  "result",
  "proof",
  "offer",
  "call_to_action",
  "other",
] as const;
export type SceneRole = (typeof sceneRoles)[number];
export const sceneRoleLabels: Record<SceneRole, string> = {
  hook: "Hook",
  problem: "Problem",
  product_intro: "Product intro",
  demo: "Demo",
  result: "Result",
  proof: "Proof",
  offer: "Offer",
  call_to_action: "Call to action",
  other: "Other",
};

export const hookTypes = [
  "audience_callout",
  "question",
  "pov_relatable_problem",
  "bold_claim",
  "result_first",
  "before_after",
  "curiosity_gap",
  "warning_contrarian",
  "social_proof",
  "storytime",
  "visual_pattern_interrupt",
  "instant_demo",
  "trend_or_sound",
  "other",
] as const;
export type HookType = (typeof hookTypes)[number];
export const hookTypeLabels: Record<HookType, string> = {
  audience_callout: "Audience callout",
  question: "Question",
  pov_relatable_problem: "POV / relatable problem",
  bold_claim: "Bold claim",
  result_first: "Result first",
  before_after: "Before and after",
  curiosity_gap: "Curiosity gap",
  warning_contrarian: "Warning or contrarian",
  social_proof: "Social proof",
  storytime: "Storytime",
  visual_pattern_interrupt: "Visual pattern interrupt",
  instant_demo: "Instant demo",
  trend_or_sound: "Trend or sound",
  other: "Other",
};

export const videoFormats = [
  "problem_solution",
  "before_after",
  "tutorial",
  "grwm",
  "routine",
  "review",
  "unboxing",
  "comparison",
  "testimonial",
  "storytime",
  "listicle",
  "other",
] as const;
export type VideoFormat = (typeof videoFormats)[number];
export const videoFormatLabels: Record<VideoFormat, string> = {
  problem_solution: "Problem and solution",
  before_after: "Before and after",
  tutorial: "Tutorial",
  grwm: "Get ready with me",
  routine: "Routine",
  review: "Review",
  unboxing: "Unboxing",
  comparison: "Comparison",
  testimonial: "Testimonial",
  storytime: "Storytime",
  listicle: "Listicle",
  other: "Other",
};

export const productionStyles = [
  "talking_head",
  "voiceover_broll",
  "hands_only",
  "text_on_screen",
  "green_screen",
  "acted_skit",
  "other",
] as const;
export type ProductionStyle = (typeof productionStyles)[number];
export const productionStyleLabels: Record<ProductionStyle, string> = {
  talking_head: "Talking head",
  voiceover_broll: "Voiceover over b-roll",
  hands_only: "Hands only",
  text_on_screen: "Text on screen",
  green_screen: "Green screen",
  acted_skit: "Acted skit",
  other: "Other",
};
