import { Form, Link } from "react-router";
import { AnalysisView } from "../components/analysis-view";
import { VideoUpload } from "../components/video-upload";
import type { Route } from "./+types/reference";
export { loader, action } from "../http/reference.server";

export default function Reference({ loaderData, actionData }: Route.ComponentProps) {
  const { source, analysis, sourceLink, uploadConfigured, pathname, canStart, job } = loaderData;
  return (
    <main>
      <Link to="/references">← Reference library</Link>
      <h1>{source.title}</h1>
      <p className="muted">Created {source.createdAt}</p>
      {source.sourceUrl && (
        <p>
          Source reference (not imported):{" "}
          {sourceLink ? (
            <a href={sourceLink} rel="noreferrer" target="_blank">
              {source.sourceUrl}
            </a>
          ) : (
            source.sourceUrl
          )}
        </p>
      )}
      {actionData?.error && <p role="alert">{actionData.error}</p>}
      {analysis === null && source.status === "awaiting_upload" && !uploadConfigured && (
        <p>Video upload isn't configured in this environment</p>
      )}
      {analysis === null && source.status === "awaiting_upload" && uploadConfigured && (
        <VideoUpload sourceVideoId={source.id} pathname={pathname} />
      )}
      {canStart && (
        <Form method="post">
          <button name="intent" value="confirm-upload">
            Start analysis
          </button>
        </Form>
      )}
      {job && (
        <p>
          Analysis job: <Link to={`/jobs/${job.id}`}>{job.status}</Link>
        </p>
      )}
      {analysis ? (
        <>
          {analysis.origin === "ai" && <p>AI analysis — check it against the video before using it in a brief.</p>}
          {source.status === "uploaded" && analysis.origin === "fixture" && (
            <p>
              This analysis was made before real video analysis was available and does not describe your uploaded video.
              Add the reference again to analyze it.
            </p>
          )}
          <Link className="button-link" to={`/briefs/new?analysisVersionId=${analysis.id}`}>
            Adapt for a product
          </Link>
          <AnalysisView version={analysis} />
          <p>Analysis correction and reanalysis arrive later.</p>
        </>
      ) : source.status === "awaiting_upload" ? (
        <p>Upload a video to start analysis. You can return to its job page at any time.</p>
      ) : null}
    </main>
  );
}
