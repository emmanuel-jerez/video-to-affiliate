import { useEffect } from "react";
import { Form, Link, useNavigation, useRevalidator } from "react-router";
import type { Route } from "./+types/job";
export { loader, action } from "../http/job.server";
export default function Job({ loaderData: job }: Route.ComponentProps) {
  const revalidator = useRevalidator();
  const navigation = useNavigation();
  const pending = job.status === "queued" || job.status === "running";
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => {
      if (revalidator.state === "idle") void revalidator.revalidate();
    }, 3000);
    return () => clearInterval(timer);
  }, [pending, revalidator]);
  return (
    <main>
      <h1>{job.kind}</h1>
      <p>
        <Link to={job.subject}>{job.subjectLabel}</Link>
      </p>
      <dl>
        <dt>Status</dt>
        <dd aria-live="polite">{job.status}</dd>
        <dt>Stage</dt>
        <dd>{job.stage}</dd>
        <dt>Attempt</dt>
        <dd>{job.attempts}</dd>
      </dl>
      {job.error && <p role="alert">{job.error.message}</p>}
      {job.result && (
        <p>
          <Link to={job.result}>View result</Link>
        </p>
      )}
      {job.canRetry && (
        <Form method="post">
          <button name="intent" value="retry" disabled={navigation.state !== "idle"}>
            Retry
          </button>
        </Form>
      )}
      {job.canStartNewAnalysis && (
        <p>
          <Link to={job.subject}>Start a new analysis from the reference page</Link>
        </p>
      )}
      <p>You can leave this page and return to check progress.</p>
    </main>
  );
}
