import { createHash } from "node:crypto";
import { Effect } from "effect";
import { z } from "zod";
import { Jobs } from "../app/domain/jobs";
import { References } from "../app/domain/references";
import { MediaStore } from "../app/domain/media-store";
import { InvalidContent, StaleJobRun } from "../app/domain/errors";
import { analysisVersionInputSchema, type Job, type JobRef, type AnalysisVersionInput } from "../app/domain/records";
import { VideoAnalyzer, AnalyzerTransientError, type UploadSession } from "../app/domain/video-analyzer";
import { transferVideo } from "../app/domain/analysis-upload";
import { cleanAnalysisText, parseAnalysisOutput, checkVideoDuration } from "../app/domain/analysis-output";
import { promptVersion } from "../app/domain/analysis-prompt";
import { VideoMissing } from "./analyze-reference-logic";

export type AnalysisRunRef = JobRef & { attempt: number };
const sessionSchema = z.object({ url: z.string(), offset: z.int().nonnegative() });
const uploadSchema = z.object({ fileName: z.string() });
const progressSchema = uploadSchema.extend({ session: sessionSchema });
const fileSchema = z.object({
  name: z.string(),
  uri: z.string(),
  mimeType: z.string(),
  state: z.enum(["PROCESSING", "ACTIVE"]),
  durationMs: z.int().nonnegative().nullable(),
});
const settingsSchema = z.object({
  api: z.literal("interactions"),
  model: z.string(),
  fps: z.number(),
  mediaResolution: z.literal("default"),
  thinkingLevel: z.literal("low"),
  maxOutputTokens: z.number(),
  timestampUnit: z.literal("milliseconds"),
  processing: z.literal("static"),
  background: z.literal(true),
  store: z.literal(true),
});
const generationSchema = z.object({ id: z.string(), settings: settingsSchema, promptVersion: z.string() });
const resultSchema = z.object({
  id: z.string(),
  status: z.enum(["in_progress", "queued", "completed"]),
  text: z.string().nullable(),
  textCleaned: z.boolean().default(false),
});
function owned<A>(schema: z.ZodType<A>, job: Job, stage: string, ref: AnalysisRunRef): A | null {
  const output = z
    .object({ runId: z.literal(ref.runId), attempt: z.literal(ref.attempt), value: schema })
    .safeParse(job.stageOutputs[stage]);
  return output.success ? output.data.value : null;
}
const context = Effect.fn("analysisContext")(function* (ref: AnalysisRunRef) {
  const jobs = yield* Jobs;
  const access = yield* jobs.requesterAccess(ref);
  const job = yield* jobs.get(access, ref.jobId);
  if (job.kind !== "analyze_reference") return yield* new InvalidContent({ message: "Expected an analysis job" });
  if (job.attempts !== ref.attempt) return yield* new StaleJobRun();
  return { jobs, access, job };
});
const save = Effect.fn("saveAnalysisStage")(function* (ref: AnalysisRunRef, stage: string, value: unknown) {
  const jobs = yield* Jobs;
  yield* jobs.requesterAccess(ref);
  yield* jobs.recordStage(ref, stage, { runId: ref.runId, attempt: ref.attempt, value });
});

export const uploadReference = Effect.fn("uploadReference")(
  function* (ref: AnalysisRunRef, metadata: { sizeBytes: number; contentType: string }) {
    const { job, access } = yield* context(ref);
    const uploaded = owned(uploadSchema, job, "upload", ref);
    if (uploaded) return uploaded.fileName;
    const analyzer = yield* VideoAnalyzer;
    const { source } = yield* (yield* References).getWithCurrentAnalysis(access, job.sourceVideoId);
    if (source.status !== "uploaded") return yield* new InvalidContent({ message: "Video has not been uploaded" });
    const fileName = `files/va-${createHash("sha256").update(`${ref.workspaceId}:${ref.jobId}:${ref.runId}:${ref.attempt}`).digest("hex").slice(0, 32)}`;
    const previous = owned(progressSchema, job, "upload-progress", ref);
    let session: UploadSession | null = previous?.session ?? null;
    // The session is authoritative until it expires or becomes unusable.
    if (previous) {
      const position = yield* analyzer.queryUpload(previous.session);
      if (position?.finalized) {
        yield* save(ref, "upload", { fileName });
        return fileName;
      }
      // A named file recovers a lost finalize response after its session is unavailable.
      if (position === null) {
        const existing = yield* analyzer.findFile(fileName);
        if (existing) {
          yield* save(ref, "upload", { fileName });
          return fileName;
        }
      }
      session = position ? { ...previous.session, offset: position.offset } : null;
    }
    if (session === null)
      session = yield* analyzer.startUpload({ ...metadata, displayName: "Reference video", fileName });
    const currentSession = session;
    yield* save(ref, "upload-progress", { fileName, session: currentSession });
    const media = yield* MediaStore;
    yield* transferVideo({
      session: currentSession,
      sizeBytes: metadata.sizeBytes,
      open: Effect.fn("openAnalysisVideo")(function* (offset) {
        const reader = yield* media.open(source.blobPathname, offset);
        if (reader === null) return yield* new VideoMissing();
        return reader;
      }),
      progress: (offset) => save(ref, "upload-progress", { fileName, session: { ...currentSession, offset } }),
    });
    yield* save(ref, "upload", { fileName });
    return fileName;
  },
  Effect.timeoutOrElse({
    duration: "45 seconds",
    orElse: () => Effect.fail(new AnalyzerTransientError({ reason: "deadline" })),
  }),
);

export const checkReferenceFile = Effect.fn("checkReferenceFile")(function* (ref: AnalysisRunRef, fileName: string) {
  const { job } = yield* context(ref);
  const previous = owned(fileSchema, job, "file", ref);
  if (previous?.state === "ACTIVE") {
    yield* checkVideoDuration(previous.durationMs);
    return previous;
  }
  const file = yield* (yield* VideoAnalyzer).getFile(fileName);
  yield* save(ref, "file", file);
  yield* checkVideoDuration(file.durationMs);
  return file;
});

export const generateReference = Effect.fn("generateReference")(function* (ref: AnalysisRunRef) {
  const { job, jobs } = yield* context(ref);
  const previous = owned(generationSchema, job, "generate", ref);
  if (previous) return previous.id;
  const file = owned(fileSchema, job, "file", ref);
  if (file?.state !== "ACTIVE") return yield* new InvalidContent({ message: "Video is not active" });
  yield* checkVideoDuration(file.durationMs);
  const analyzer = yield* VideoAnalyzer;
  const settings = yield* analyzer.settings(file.durationMs);
  yield* jobs.requesterAccess(ref);
  const id = yield* analyzer.startInteraction(file, settings);
  // No remote work or validation between the paid POST and persisting its handle.
  yield* jobs.recordStage(ref, "generate", {
    runId: ref.runId,
    attempt: ref.attempt,
    value: { id, settings, promptVersion },
  });
  return id;
});
export const checkReferenceInteraction = Effect.fn("checkReferenceInteraction")(function* (
  ref: AnalysisRunRef,
  id: string,
) {
  const { job } = yield* context(ref);
  const previous = owned(resultSchema, job, "interaction", ref);
  if (previous?.status === "completed") return true;
  const result = yield* (yield* VideoAnalyzer).getInteraction(id);
  const text = result.text === null ? null : cleanAnalysisText(result.text);
  yield* save(ref, "interaction", { ...result, text, textCleaned: text !== result.text });
  return result.status === "completed";
});
export const parseReferenceAnalysis = Effect.fn("parseReferenceAnalysis")(function* (ref: AnalysisRunRef) {
  const { job } = yield* context(ref);
  const previous = owned(analysisVersionInputSchema, job, "analyze", ref);
  if (previous) return previous;
  const generation = owned(generationSchema, job, "generate", ref);
  const result = owned(resultSchema, job, "interaction", ref);
  const file = owned(fileSchema, job, "file", ref);
  if (!generation || !file || result?.status !== "completed" || result.text === null)
    return yield* new InvalidContent({ message: "Analysis result is unavailable" });
  const content = yield* parseAnalysisOutput(result.text, file.durationMs, result.textCleaned);
  const input: AnalysisVersionInput = {
    content,
    origin: "ai",
    schemaVersion: 2,
    modelId: generation.settings.model,
    promptVersion: generation.promptVersion,
    settings: generation.settings,
  };
  yield* save(ref, "analyze", input);
  return input;
});

export const cleanupReference = Effect.fn("cleanupReference")(
  function* (ref: AnalysisRunRef) {
    // Cleanup is run-owned and needs no job write (including after completion or lost membership).
    const name = `files/va-${createHash("sha256").update(`${ref.workspaceId}:${ref.jobId}:${ref.runId}:${ref.attempt}`).digest("hex").slice(0, 32)}`;
    yield* (yield* VideoAnalyzer).deleteFile(name);
  },
  Effect.catch((error) => Effect.sync(() => console.error(error._tag))),
);
