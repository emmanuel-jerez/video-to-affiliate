import { Effect } from "effect";
import { z } from "zod";
import { Jobs } from "../app/domain/jobs";
import { Briefs } from "../app/domain/briefs";
import { Products } from "../app/domain/products";
import { References } from "../app/domain/references";
import { InvalidContent, StaleJobRun, VersionConflict } from "../app/domain/errors";
import { analysisVersionIdSchema, productVersionIdSchema, briefVersionIdSchema } from "../app/domain/ids";
import { briefVersionInputSchema, type BriefVersionInput, type Job, type JobRef } from "../app/domain/records";
import { VideoAnalyzer, AnalysisOutputError } from "../app/domain/video-analyzer";
import { briefPromptVersion } from "../app/domain/brief-prompt";
import { cleanAnalysisText } from "../app/domain/analysis-output";
import { parseBriefOutput } from "../app/domain/brief-output";

export type BriefRunRef = JobRef & { attempt: number };
const inputsSchema = z.object({
  analysisVersionId: analysisVersionIdSchema,
  productVersionId: productVersionIdSchema,
  expectedCurrentVersionId: briefVersionIdSchema.nullable(),
});
const settingsSchema = z.object({
  api: z.literal("interactions"),
  model: z.string(),
  thinkingLevel: z.literal("low"),
  maxOutputTokens: z.int().positive(),
  timestampUnit: z.literal("milliseconds"),
  background: z.literal(true),
  store: z.literal(true),
});
const generationSchema = z.object({ id: z.string(), settings: settingsSchema, promptVersion: z.string() });
const resultSchema = z.object({
  id: z.string(),
  status: z.enum(["in_progress", "queued", "completed"]),
  text: z.string().nullable(),
  textCleaned: z.boolean(),
});
function owned<A>(schema: z.ZodType<A>, job: Job, stage: string, ref: BriefRunRef): A | null {
  const result = z
    .object({ runId: z.literal(ref.runId), attempt: z.literal(ref.attempt), value: schema })
    .safeParse(job.stageOutputs[stage]);
  return result.success ? result.data.value : null;
}
const context = Effect.fn("briefContext")(function* (ref: BriefRunRef) {
  const jobs = yield* Jobs;
  const access = yield* jobs.requesterAccess(ref);
  const job = yield* jobs.get(access, ref.jobId);
  if (job.kind !== "generate_brief") return yield* new InvalidContent({ message: "Expected a brief generation job" });
  if (job.attempts !== ref.attempt) return yield* new StaleJobRun();
  return { jobs, job, access };
});
const save = Effect.fn("saveBriefStage")(function* (ref: BriefRunRef, stage: string, value: unknown) {
  const jobs = yield* Jobs;
  yield* jobs.requesterAccess(ref);
  yield* jobs.recordStage(ref, stage, { runId: ref.runId, attempt: ref.attempt, value });
});
const loadInputs = Effect.fn("loadBriefInputs")(function* (ref: BriefRunRef) {
  const { job, access } = yield* context(ref);
  const inputs = owned(inputsSchema, job, "inputs", ref);
  if (
    !inputs ||
    inputs.analysisVersionId !== job.analysisVersionId ||
    inputs.productVersionId !== job.productVersionId ||
    inputs.expectedCurrentVersionId !== job.briefVersionId
  )
    return yield* new InvalidContent({ message: "Brief inputs are unavailable" });
  const references = yield* References;
  const products = yield* Products;
  const [analysis, product] = yield* Effect.all(
    [
      references.getAnalysisVersion(access, inputs.analysisVersionId),
      products.getVersion(access, inputs.productVersionId),
    ],
    { concurrency: 2 },
  );
  return { job, analysis, product, inputs };
});

export const inspectBrief = Effect.fn("inspectBrief")(function* (ref: BriefRunRef) {
  const { job, access } = yield* context(ref);
  if (job.briefId !== null) {
    const { brief } = yield* (yield* Briefs).getCurrent(access, job.briefId);
    if (brief.currentVersionId !== job.briefVersionId) return yield* new VersionConflict();
  }
  const previous = owned(inputsSchema, job, "inputs", ref);
  if (previous) return previous;
  const references = yield* References;
  const products = yield* Products;
  yield* Effect.all(
    [references.getAnalysisVersion(access, job.analysisVersionId), products.getVersion(access, job.productVersionId)],
    { concurrency: 2 },
  );
  const inputs = {
    analysisVersionId: job.analysisVersionId,
    productVersionId: job.productVersionId,
    expectedCurrentVersionId: job.briefVersionId,
  };
  yield* save(ref, "inputs", inputs);
  return inputs;
});

export const startBriefGeneration = Effect.fn("startBriefGeneration")(function* (ref: BriefRunRef) {
  const { job, jobs } = yield* context(ref);
  const previous = owned(generationSchema, job, "generate", ref);
  if (previous) return previous.id;
  const { analysis, product } = yield* loadInputs(ref);
  const analyzer = yield* VideoAnalyzer;
  const settings = yield* analyzer.briefSettings(analysis.content.scenes.length);
  yield* jobs.requesterAccess(ref);
  const id = yield* analyzer.startBriefInteraction(analysis.content, product.content, settings, job.options);
  // No fallible work between accepting the paid request and saving its handle.
  yield* jobs.recordStage(ref, "generate", {
    runId: ref.runId,
    attempt: ref.attempt,
    value: { id, settings, promptVersion: briefPromptVersion },
  });
  return id;
});

export const checkBriefInteraction = Effect.fn("checkBriefInteraction")(function* (ref: BriefRunRef, id: string) {
  const { job } = yield* context(ref);
  const previous = owned(resultSchema, job, "interaction", ref);
  if (previous?.status === "completed") return true;
  const result = yield* (yield* VideoAnalyzer).getInteraction(id);
  if (result.id !== id) return yield* new AnalysisOutputError({ paths: ["interaction.id"] });
  const text = result.text === null ? null : cleanAnalysisText(result.text);
  yield* save(ref, "interaction", { id: result.id, status: result.status, text, textCleaned: text !== result.text });
  return result.status === "completed";
});

export const parseGeneratedBrief = Effect.fn("parseGeneratedBrief")(function* (ref: BriefRunRef) {
  const { job } = yield* context(ref);
  const previous = owned(briefVersionInputSchema, job, "parse", ref);
  if (previous) return previous;
  const generation = owned(generationSchema, job, "generate", ref);
  const result = owned(resultSchema, job, "interaction", ref);
  if (!generation || result?.status !== "completed" || result.text === null)
    return yield* new InvalidContent({ message: "Brief result is unavailable" });
  const { analysis, product, inputs } = yield* loadInputs(ref);
  const parsed = parseBriefOutput(result.text, analysis.content, product.content, result.textCleaned, job.options);
  if (!parsed.ok) return yield* new AnalysisOutputError({ paths: parsed.paths });
  const input: BriefVersionInput = {
    schemaVersion: 3,
    origin: "ai",
    modelId: generation.settings.model,
    promptVersion: generation.promptVersion,
    settings: generation.settings,
    analysisVersionId: inputs.analysisVersionId,
    productVersionId: inputs.productVersionId,
    options: job.options,
    content: parsed.content,
  };
  yield* save(ref, "parse", input);
  return input;
});
