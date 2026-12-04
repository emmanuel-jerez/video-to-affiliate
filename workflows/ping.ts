import { Effect } from "effect";
import { getWorkflowMetadata } from "workflow";
import { databaseLayer } from "../app/db/database.server";
import { savePingLogic, readPingLogic, type PingResult } from "./ping-logic";
import { runPingStep } from "./ping-step-logic";

export async function ping(input: unknown) {
  "use workflow";
  const saved = await savePingStep(input);
  return readPingStep(saved.runId);
}

async function savePingStep(input: unknown) {
  "use step";
  const { workflowRunId } = getWorkflowMetadata();
  return runPingStep(savePingLogic(input, workflowRunId).pipe(Effect.provide(databaseLayer)));
}

async function readPingStep(runId: string): Promise<PingResult> {
  "use step";
  return runPingStep(readPingLogic(runId).pipe(Effect.provide(databaseLayer)));
}
