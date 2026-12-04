import { Effect } from "effect";
import { getWorkflowMetadata, sleep } from "workflow";
import { Jobs } from "../app/domain/jobs";
import type { JobId, BriefVersionId } from "../app/domain/ids";
import type { BriefVersionInput } from "../app/domain/records";
import { BRIEF_POLL_BUDGET_MS } from "../app/domain/video-analyzer";
import {
  inspectBrief,
  startBriefGeneration,
  checkBriefInteraction,
  parseGeneratedBrief,
  type BriefRunRef,
} from "./generate-brief-logic";
import { runBriefStep, failBriefStep } from "./generate-brief-step-logic";

export type GenerateBriefInput = { workspaceId: string; jobId: JobId; attempt: number };
export async function generateBrief(input: GenerateBriefInput) {
  "use workflow";
  const claimed = await claimStep(input);
  if (!claimed.active) return;
  const ref = claimed.value;
  try {
    const inputs = await inspectStep(ref);
    if (!inputs.active) return;
    const generated = await generateStep(ref);
    if (!generated.active) return;
    const started = Date.now();
    let delay = 2000;
    for (;;) {
      const result = await interactionStep(ref, generated.value);
      if (!result.active) return;
      if (result.value) break;
      const remaining = BRIEF_POLL_BUDGET_MS - (Date.now() - started);
      if (remaining <= 0) {
        await timedOutStep(ref);
        return;
      }
      await sleep(Math.min(delay, remaining));
      delay = Math.min(delay * 2, 30000);
    }
    const parsed = await parseStep(ref);
    if (!parsed.active) return;
    await completeStep(ref, inputs.value.expectedCurrentVersionId, parsed.value);
  } catch (error) {
    const settled = await finishFailedStep(ref);
    if (settled.active) throw error;
  }
}
async function claimStep(input: GenerateBriefInput) {
  "use step";
  const ref = {
    workspaceId: input.workspaceId,
    jobId: input.jobId,
    runId: getWorkflowMetadata().workflowRunId,
    attempt: input.attempt,
  };
  return runBriefStep(
    ref,
    Effect.gen(function* () {
      yield* (yield* Jobs).claim(ref, input.attempt);
      return ref;
    }),
    false,
  );
}
async function inspectStep(ref: BriefRunRef) {
  "use step";
  return runBriefStep(ref, inspectBrief(ref));
}
async function generateStep(ref: BriefRunRef) {
  "use step";
  return runBriefStep(ref, startBriefGeneration(ref));
}
async function interactionStep(ref: BriefRunRef, id: string) {
  "use step";
  return runBriefStep(ref, checkBriefInteraction(ref, id));
}
async function parseStep(ref: BriefRunRef) {
  "use step";
  return runBriefStep(ref, parseGeneratedBrief(ref));
}
async function completeStep(ref: BriefRunRef, expected: BriefVersionId | null, input: BriefVersionInput) {
  "use step";
  // Completion owns access and replay checks; never call requesterAccess before it.
  return runBriefStep(
    ref,
    Effect.gen(function* () {
      yield* (yield* Jobs).completeBrief(ref, expected, input);
    }),
  );
}
async function timedOutStep(ref: BriefRunRef) {
  "use step";
  return failBriefStep(ref, {
    code: "BRIEF_FAILED",
    message: "Brief generation took too long to finish. Please retry.",
    retryable: true,
  });
}
async function finishFailedStep(ref: BriefRunRef) {
  "use step";
  return failBriefStep(ref, {
    code: "PROCESSING_FAILED",
    message: "Processing stopped before finishing. Please retry.",
    retryable: true,
  });
}
