import {
  briefContentV3Schema,
  checkBriefReferences,
  type AnalysisContent,
  type BriefContentV3,
  type ProductProfile,
  type BriefGenerationOptions,
} from "./contracts";
import { cleanAnalysisText } from "./analysis-output";
import { modelBriefSchemaFor } from "./brief-prompt";

const normalized = (text: string) =>
  text
    .toLocaleLowerCase("en")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const containsWordStart = (text: string, prefix: string) => ` ${text}`.includes(` ${prefix}`);

function textValues(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textValues);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(textValues);
  return [];
}

// Keep qualifiers and negations (only, no, not, never) as content words.
const stopwords = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "in",
  "is",
  "it",
  "of",
  "on",
  "or",
  "the",
  "to",
  "with",
  "your",
]);

export function checkBriefQuality(
  content: BriefContentV3,
  product: ProductProfile,
  options?: BriefGenerationOptions,
): string[] {
  const flags: string[] = [];
  if (content.hookOptions.length === 0) flags.push("No hook options were provided.");
  for (const beat of content.beats) {
    for (const [index, point] of beat.talkingPoints.entries()) {
      for (const segment of point.segments) {
        if (segment.kind === "line" && segment.text.trim().split(/\s+/u).filter(Boolean).length > 20)
          flags.push(`${beat.id}, talking point ${index + 1}: spoken line exceeds 20 words.`);
        if (segment.kind === "onScreenText" && !options?.allowOnScreenText)
          flags.push(`${beat.id}, talking point ${index + 1}: on-screen text was not enabled.`);
      }
    }
  }
  // Normalize the actual text, so JSON escapes cannot hide word boundaries.
  const allText = textValues(content).map(normalized);
  for (const phrase of product.mustAvoid) {
    const prefix = normalized(phrase);
    if (prefix && allText.some((text) => containsWordStart(text, prefix)))
      flags.push(`Review must-avoid phrase: ${phrase}`);
  }
  // Overview text alone does not tell the creator where to carry out a must-say.
  // Each direction stands alone: a segment cannot borrow missing facts from another segment.
  const directions = [
    ...content.beats.flatMap((beat) => [
      ...beat.visualActions,
      ...beat.talkingPoints.flatMap((point) => point.segments.map((segment) => segment.text)),
      ...beat.rules,
    ]),
    ...content.preFilming,
  ].map(normalized);
  for (const line of product.mustSay) {
    const words = normalized(line)
      .split(" ")
      .filter((word) => word && !stopwords.has(word));
    const covers = (item: string) => words.every((word) => containsWordStart(item, word));
    // The creator chooses one hook, so every alternative must carry the complete requirement.
    const hooksCover =
      content.hookOptions.length > 0 && content.hookOptions.every((hook) => covers(normalized(hook.line)));
    if (words.length > 0 && !directions.some(covers) && !hooksCover)
      flags.push(`Must-say coverage needs review: ${line}`);
  }
  return flags;
}

export function parseBriefOutput(
  text: string,
  analysis: AnalysisContent,
  product: ProductProfile,
  textCleaned = false,
  options?: BriefGenerationOptions,
): { ok: true; content: BriefContentV3 } | { ok: false; paths: string[] } {
  let cleaned = textCleaned;
  const clean = (value: unknown): unknown => {
    if (typeof value === "string") {
      const next = cleanAnalysisText(value);
      if (next !== value) cleaned = true;
      return next;
    }
    if (Array.isArray(value)) return value.map(clean);
    if (value !== null && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [clean(key), clean(item)]));
    return value;
  };
  let json: unknown;
  try {
    const raw = cleanAnalysisText(text);
    if (raw !== text) cleaned = true;
    json = clean(JSON.parse(raw));
  } catch {
    return { ok: false, paths: [] };
  }
  const model = modelBriefSchemaFor(analysis.durationMs, product, options).safeParse(json);
  if (!model.success) return { ok: false, paths: model.error.issues.map((issue) => issue.path.join(".")) };
  const parsed = briefContentV3Schema.safeParse({
    ...model.data,
    adCode: options?.adCode ?? "",
    creatorType: options?.creatorType ?? "",
    offer: options?.offer ?? "",
    beats: model.data.beats.map((beat, index) => ({ ...beat, id: `beat-${index + 1}` })),
    reviewNotes: [],
  });
  if (!parsed.success) return { ok: false, paths: parsed.error.issues.map((issue) => issue.path.join(".")) };
  // Report paths, never provider text, across the error/logging boundary.
  if (checkBriefReferences(parsed.data, analysis, product).length) return { ok: false, paths: ["beats.references"] };
  const content = parsed.data;
  content.reviewNotes = checkBriefQuality(content, product, options);
  if (cleaned)
    content.reviewNotes.push(
      "Model text was cleaned to remove unsupported characters (NUL or lone UTF-16 surrogates).",
    );
  return { ok: true, content };
}
