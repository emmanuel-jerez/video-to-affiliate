import { Effect, Predicate } from "effect";
import { analysisContentSchema, checkAnalysisReferences, checkAnalysisTiming } from "./contracts";
import { modelAnalysisSchema } from "./analysis-prompt";
import { AnalysisOutputError, AnalysisTooLong, MAX_ANALYSIS_DURATION_MS } from "./video-analyzer";

export function cleanAnalysisText(text: string): string {
  return text.replaceAll("\u0000", "").replace(/[\ud800-\udfff]/gu, "");
}

export const checkVideoDuration = Effect.fn("checkVideoDuration")(function* (durationMs: number | null) {
  if (durationMs !== null && durationMs > MAX_ANALYSIS_DURATION_MS) return yield* new AnalysisTooLong();
});

export const parseAnalysisOutput = Effect.fn("parseAnalysisOutput")(function* (
  text: string,
  mediaDurationMs: number | null,
  textCleaned = false,
) {
  yield* checkVideoDuration(mediaDurationMs);
  const json = yield* Effect.try({
    try: () => JSON.parse(text) as unknown,
    catch: () => new AnalysisOutputError({ paths: [] }),
  });
  let cleaned = textCleaned;
  const normalize = (value: unknown): unknown => {
    if (typeof value === "string") {
      const next = cleanAnalysisText(value);
      if (next !== value) cleaned = true;
      return next;
    }
    if (Array.isArray(value)) return value.map(normalize);
    if (Predicate.isObject(value))
      return Object.fromEntries(Object.entries(value).map(([key, v]) => [normalize(key), normalize(v)]));
    return value;
  };
  const normalized = yield* Effect.try({
    try: () => normalize(json),
    catch: () => new AnalysisOutputError({ paths: [] }),
  });
  const parsed = modelAnalysisSchema.safeParse(normalized);
  if (!parsed.success)
    return yield* new AnalysisOutputError({ paths: parsed.error.issues.map((i) => i.path.join(".")) });
  const model = parsed.data;
  const durationMs = mediaDurationMs ?? model.durationMs;
  if (mediaDurationMs === null && durationMs > MAX_ANALYSIS_DURATION_MS)
    return yield* new AnalysisOutputError({ paths: ["durationMs"] });
  const reviewNotes = [...model.reviewNotes];
  if (cleaned)
    reviewNotes.push("Model text was cleaned to remove unsupported characters (NUL or lone UTF-16 surrogates).");
  if (mediaDurationMs === null)
    reviewNotes.push("Video duration is a model estimate because media duration metadata was unavailable.");
  let clamped = false;
  let repairedOverlap = false;
  const end = (value: number) => {
    if (value > durationMs && value - durationMs <= 1000) {
      clamped = true;
      return durationMs;
    }
    return value;
  };
  let previousEnd = 0;
  const scenes = model.scenes.map(({ startMs: modelStartMs, endMs: modelEndMs, ...scene }) => {
    let startMs = modelStartMs;
    if (startMs < previousEnd && previousEnd - startMs <= 50) {
      startMs = previousEnd;
      repairedOverlap = true;
    }
    const endMs = end(modelEndMs);
    previousEnd = endMs;
    // Inherit only the parent's moved bounds, so existing caption errors are not repaired.
    const captionTime = (value: number) => {
      if (startMs > modelStartMs && value >= modelStartMs && value < startMs) return startMs;
      if (endMs < modelEndMs && value > endMs && value <= modelEndMs) return endMs;
      return value;
    };
    return {
      ...scene,
      startMs,
      endMs,
      onScreenText: scene.onScreenText.map((caption) => ({
        ...caption,
        ...(caption.startMs === undefined ? {} : { startMs: captionTime(caption.startMs) }),
        ...(caption.endMs === undefined ? {} : { endMs: captionTime(caption.endMs) }),
      })),
      referenceFrameArtifactIds: [],
    };
  });
  const transcript = model.transcript.map(({ endMs, ...segment }) => ({ ...segment, endMs: end(endMs) }));
  if (clamped)
    reviewNotes.push("Scene or transcript ends within one second of the media duration were clamped to the duration.");
  if (repairedOverlap) reviewNotes.push("Scene overlaps of at most 50 ms were adjusted for timestamp rounding.");
  const content = analysisContentSchema.safeParse({
    durationMs,
    scenes,
    transcript,
    creative: model.creative,
    reviewNotes,
  });
  if (!content.success)
    return yield* new AnalysisOutputError({ paths: content.error.issues.map((i) => i.path.join(".")) });
  if (checkAnalysisTiming(content.data).length || checkAnalysisReferences(content.data).length)
    return yield* new AnalysisOutputError({ paths: ["scenes", "transcript", "creative.whyItWorks"] });
  return content.data;
});
