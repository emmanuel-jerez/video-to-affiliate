import { Clock, Effect, Result } from "effect";
import {
  VideoAnalyzer,
  AnalysisOutputError,
  BRIEF_POLL_BUDGET_MS,
  type InteractionDiagnostics,
  type BriefGenerationSettings,
} from "../app/domain/video-analyzer";
import { videoAnalyzerLayer } from "../app/domain/video-analyzer.server";
import { sampleAnalysis, sampleProductV2 } from "../app/domain/fixtures";
import { parseBriefOutput } from "../app/domain/brief-output";

export async function smokeBrief() {
  const startedAt = performance.now();
  let diagnostics: InteractionDiagnostics | undefined;
  let settings: BriefGenerationSettings | undefined;
  const result = await Effect.runPromise(
    Effect.result(
      Effect.gen(function* () {
        const analyzer = yield* VideoAnalyzer;
        settings = yield* analyzer.briefSettings(sampleAnalysis.scenes.length);
        // Exactly one POST per invocation: no automatic retries of a paid generation.
        const id = yield* analyzer.startBriefInteraction(sampleAnalysis, sampleProductV2, settings);
        const started = yield* Clock.currentTimeMillis;
        let delay = 2000;
        for (;;) {
          const interaction = yield* analyzer.getInteraction(id);
          diagnostics = interaction.diagnostics;
          switch (interaction.status) {
            case "completed": {
              const parsed = parseBriefOutput(interaction.text ?? "", sampleAnalysis, sampleProductV2);
              if (!parsed.ok) return yield* new AnalysisOutputError({ paths: parsed.paths });
              return parsed.content;
            }
            case "in_progress":
            case "queued":
              break;
            default:
              return yield* Effect.die(interaction.status satisfies never);
          }
          const remaining = BRIEF_POLL_BUDGET_MS - ((yield* Clock.currentTimeMillis) - started);
          if (remaining <= 0) return yield* new AnalysisOutputError({ paths: ["interaction.status"] });
          yield* Effect.sleep(Math.min(delay, remaining));
          delay = Math.min(delay * 2, 30000);
        }
      }).pipe(Effect.provide(videoAnalyzerLayer)),
    ),
  );
  if (Result.isFailure(result) && "diagnostics" in result.failure) diagnostics = result.failure.diagnostics;
  const metrics = `elapsedMs=${Math.round(performance.now() - startedAt)} status=${diagnostics?.status ?? "unavailable"} outputTokens=${diagnostics?.outputTokens ?? "unavailable"} thoughtTokens=${diagnostics?.thoughtTokens ?? "unavailable"} inputTokens=${diagnostics?.inputTokens ?? "unavailable"} maxOutputTokens=${settings?.maxOutputTokens ?? "unavailable"}`;
  switch (result._tag) {
    case "Failure": {
      const error = result.failure;
      console.error(
        `FAIL smoke:brief ${error._tag}${"status" in error ? ` httpStatus=${error.status}` : ""}${"paths" in error ? ` paths=${error.paths.join(",")}` : ""} ${metrics}`,
      );
      process.exitCode = 1;
      break;
    }
    case "Success":
      console.log(
        `PASS smoke:brief beats=${result.success.beats.length} flags=${result.success.reviewNotes.length} ${metrics}`,
      );
      break;
    default:
      throw result satisfies never;
  }
}
