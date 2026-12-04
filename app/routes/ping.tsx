import { Form, useActionData, useLoaderData } from "react-router";
import { pingNameLength } from "../domain/ping";
import { loadPing, submitPing } from "../http/ping.server";
import type { Route } from "./+types/ping";

export function loader(args: Route.LoaderArgs) {
  return loadPing(args);
}

export function action(args: Route.ActionArgs) {
  return submitPing(args);
}

export default function Ping() {
  const run = useLoaderData<typeof loader>();
  const submission = useActionData<typeof action>();
  return (
    <main>
      <h1>Affiliate brief toolchain</h1>
      <Form method="post">
        <label>
          Name <input name="name" defaultValue="Workflow" required maxLength={pingNameLength.max} />
        </label>
        <button type="submit">Start ping workflow</button>
      </Form>
      {submission &&
        ("runId" in submission ? (
          <p>
            Run: <a href={`/ping?runId=${submission.runId}`}>{submission.runId}</a>
          </p>
        ) : (
          <p role="alert">{submission.error}</p>
        ))}
      {"error" in run ? (
        <p role="alert">{run.error}</p>
      ) : (
        run.runId && (
          <section>
            <p>Run: {run.runId}</p>
            <p>Status: {run.status}</p>
            {run.result && (
              <>
                <h2>Workflow result</h2>
                <p>{run.result.message}</p>
                <dl>
                  <dt>ID</dt>
                  <dd>{run.result.id}</dd>
                  <dt>Run ID</dt>
                  <dd>{run.result.runId}</dd>
                  <dt>Name</dt>
                  <dd>{run.result.name}</dd>
                  <dt>Created</dt>
                  <dd>{run.result.createdAt}</dd>
                </dl>
              </>
            )}
            {run.record && (
              <>
                <h2>Stored record</h2>
                <dl>
                  <dt>ID</dt>
                  <dd>{run.record.id}</dd>
                  <dt>Run ID</dt>
                  <dd>{run.record.runId}</dd>
                  <dt>Name</dt>
                  <dd>{run.record.name}</dd>
                  <dt>Created</dt>
                  <dd>{run.record.createdAt}</dd>
                </dl>
              </>
            )}
            <a href={`/ping?runId=${run.runId}`}>Refresh status</a>
          </section>
        )
      )}
    </main>
  );
}
