import { Effect } from "effect";
import { getWorkflowMetadata, sleep } from "workflow";
import { Jobs } from "../app/domain/jobs";
import type { JobId, AnalysisVersionId } from "../app/domain/ids";
import type { JobRef, AnalysisVersionInput } from "../app/domain/records";
import { inspectReference } from "./analyze-reference-logic";
import { runAnalysisStep, failAnalysisStep } from "./analyze-reference-step-logic";

import {
  uploadReference,
  checkReferenceFile,
  generateReference,
  checkReferenceInteraction,
  parseReferenceAnalysis,
  cleanupReference,
  type AnalysisRunRef,
} from "./analyze-reference-gemini";
import { ANALYSIS_POLL_BUDGET_MS } from "../app/domain/video-analyzer";

export type AnalyzeReferenceInput = { workspaceId: string; jobId: JobId; attempt: number };
export async function analyzeReference(input: AnalyzeReferenceInput) {
  "use workflow";
  const claimed = await claimStep(input);
  if (!claimed.active) return;
  const ref = claimed.value;
  try {
    const inspected = await inspectStep(ref);
    if (!inspected.active) return;
    const uploaded = await uploadStep(ref, inspected.value);
    if (!uploaded.active) return;
    let started = Date.now();
    let delay = 2000;
    for (;;) {
      const file = await fileStatusStep(ref, uploaded.value);
      if (!file.active) return;
      if (file.value.state === "ACTIVE") break;
      if (Date.now() - started >= ANALYSIS_POLL_BUDGET_MS) {
        await analysisTimedOutStep(ref);
        return;
      }
      await sleep(Math.min(delay, ANALYSIS_POLL_BUDGET_MS - (Date.now() - started)));
      delay = Math.min(delay * 2, 30000);
    }
    const generated = await generateStep(ref);
    if (!generated.active) return;
    started = Date.now();
    delay = 2000;
    for (;;) {
      const result = await interactionStatusStep(ref, generated.value);
      if (!result.active) return;
      if (result.value) break;
      if (Date.now() - started >= ANALYSIS_POLL_BUDGET_MS) {
        await analysisTimedOutStep(ref);
        return;
      }
      await sleep(Math.min(delay, ANALYSIS_POLL_BUDGET_MS - (Date.now() - started)));
      delay = Math.min(delay * 2, 30000);
    }
    const analyzed = await analyzeStep(ref);
    if (!analyzed.active) return;
    await completeStep(ref, inspected.value.expectedCurrentVersionId, analyzed.value);
  } catch (error) {
    const settled = await finishFailedStep(ref);
    if (settled.active) throw error;
  } finally {
    try {
      await cleanupStep(ref);
    } catch {
      /* Cleanup cannot change the job or workflow outcome. */
    }
  }
}
async function claimStep(input: AnalyzeReferenceInput) {
  "use step";
  const ref = {
    workspaceId: input.workspaceId,
    jobId: input.jobId,
    runId: getWorkflowMetadata().workflowRunId,
    attempt: input.attempt,
  };
  return runAnalysisStep(
    ref,
    Effect.gen(function* () {
      yield* (yield* Jobs).claim(ref, input.attempt);
      return ref;
    }),
    false,
  );
}
async function inspectStep(ref: JobRef) {
  "use step";
  return runAnalysisStep(ref, inspectReference(ref));
}
async function analyzeStep(ref: AnalysisRunRef) {
  "use step";
  return runAnalysisStep(ref, parseReferenceAnalysis(ref));
}
async function completeStep(ref: JobRef, expected: AnalysisVersionId | null, input: AnalysisVersionInput) {
  "use step";
  return runAnalysisStep(
    ref,
    Effect.gen(function* () {
      yield* (yield* Jobs).completeAnalysis(ref, expected, input);
    }),
  );
}
async function finishFailedStep(ref: JobRef) {
  "use step";
  return failAnalysisStep(ref, {
    code: "PROCESSING_FAILED",
    message: "Processing stopped before finishing. Please retry.",
    retryable: true,
  });
}

async function uploadStep(ref: AnalysisRunRef, metadata: { sizeBytes: number; contentType: string }) {
  "use step";
  return runAnalysisStep(ref, uploadReference(ref, metadata));
}
uploadStep.maxRetries = 20;
async function fileStatusStep(ref: AnalysisRunRef, fileName: string) {
  "use step";
  return runAnalysisStep(ref, checkReferenceFile(ref, fileName));
}
async function generateStep(ref: AnalysisRunRef) {
  "use step";
  return runAnalysisStep(ref, generateReference(ref));
}
async function interactionStatusStep(ref: AnalysisRunRef, id: string) {
  "use step";
  return runAnalysisStep(ref, checkReferenceInteraction(ref, id));
}
async function analysisTimedOutStep(ref: AnalysisRunRef) {
  "use step";
  return failAnalysisStep(ref, {
    code: "ANALYSIS_FAILED",
    message: "The video analysis took too long to finish. Please retry.",
    retryable: true,
  });
}
async function cleanupStep(ref: AnalysisRunRef) {
  "use step";
  try {
    const { domainLayer } = await import("../app/domain/layers.server");
    await Effect.runPromise(cleanupReference(ref).pipe(Effect.provide(domainLayer)));
  } catch {
    console.error("AnalyzerCleanupError");
  }
}
