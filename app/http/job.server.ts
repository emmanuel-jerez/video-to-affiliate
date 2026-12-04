import { Effect } from "effect";
import { redirect } from "react-router";
import { Jobs } from "../domain/jobs";
import { References } from "../domain/references";
import { Briefs } from "../domain/briefs";
import { canRequestAnalysisAfter, canRequestBriefAfter } from "../domain/analysis-request";
import { JobRecovery } from "../domain/job-recovery";
import { jobIdSchema } from "../domain/ids";
import { InvalidContent } from "../domain/errors";
import { formText } from "../domain/form";
import { readForm, routeId, runRoute } from "./route.server";
import { startAnalysis } from "./start-analysis.server";
import { startBrief } from "./start-brief.server";
import type { Route } from "../routes/+types/job";

export function loader({ context, params }: Route.LoaderArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const id = yield* routeId(jobIdSchema, params.jobId);
      const job = yield* (yield* JobRecovery).reconcile(access, id);
      let kind: string;
      let subject: string;
      let result: string | null;
      let subjectLabel = "View subject";
      let canStartNewAnalysis = false;
      switch (job.kind) {
        case "analyze_reference":
          kind = "Reference analysis";
          subject = `/references/${job.sourceVideoId}`;
          result = job.resultAnalysisVersionId ? subject : null;
          if (canRequestAnalysisAfter(job)) {
            const jobs = yield* Jobs;
            const references = yield* References;
            const [latest, { analysis }] = yield* Effect.all(
              [
                jobs.latestForSource(access, job.sourceVideoId),
                references.getWithCurrentAnalysis(access, job.sourceVideoId),
              ],
              { concurrency: 2 },
            );
            canStartNewAnalysis = latest?.id === job.id && analysis === null;
          }
          break;
        case "generate_brief":
          kind = "Brief generation";
          subject = job.briefId ? `/briefs/${job.briefId}` : `/briefs/new?analysisVersionId=${job.analysisVersionId}`;
          if (job.briefId && job.status === "failed" && job.error?.code === "VERSION_CONFLICT")
            subjectLabel = "Return to the brief to generate again";
          if (!job.briefId) {
            subjectLabel = "Choose brief inputs";
            if (job.status === "failed" && job.error?.retryable === false && !canRequestBriefAfter(job)) {
              subject = "/briefs/new";
              subjectLabel = "Choose different inputs";
            }
          }
          result = job.resultBriefVersionId
            ? `/briefs/${(yield* (yield* Briefs).getVersion(access, job.resultBriefVersionId)).briefId}`
            : null;
          break;
        case "export_brief":
          kind = "Brief export";
          subject = "/briefs";
          result = null;
          break;
        default:
          return yield* Effect.die(job satisfies never);
      }
      return {
        kind,
        subject,
        subjectLabel,
        result,
        status: job.status,
        stage: job.stage,
        attempts: job.attempts,
        error: job.error ? { message: job.error.message } : null,
        canRetry:
          (job.kind === "analyze_reference" || job.kind === "generate_brief") &&
          job.status === "failed" &&
          job.error?.retryable === true,
        canStartNewAnalysis,
      };
    }),
  );
}
export function action({ context, params, request }: Route.ActionArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const form = yield* readForm(request);
      if (formText(form, "intent") !== "retry") return yield* new InvalidContent({ message: "Unknown action" });
      const id = yield* routeId(jobIdSchema, params.jobId);
      const jobs = yield* Jobs;
      const existing = yield* jobs.get(access, id);
      switch (existing.kind) {
        case "analyze_reference":
        case "generate_brief":
          break;
        case "export_brief":
          return yield* new InvalidContent({ message: "This job cannot be started here" });
        default:
          return yield* Effect.die(existing satisfies never);
      }
      const job = yield* jobs.retry(access, id);
      switch (job.kind) {
        case "generate_brief":
          yield* startBrief(access, job);
          break;
        case "analyze_reference":
          yield* startAnalysis(access, job);
          break;
        case "export_brief":
          return yield* new InvalidContent({ message: "This job cannot be started here" });
        default:
          return yield* Effect.die(job satisfies never);
      }
      return redirect(`/jobs/${id}`);
    }),
  );
}
