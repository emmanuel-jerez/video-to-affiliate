import { Effect } from "effect";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { sampleAnalysis } from "../domain/fixtures";
import { sourceVideoInputSchema } from "../domain/records";
import { STORABLE_TEXT_MESSAGE } from "../domain/storable";
import { formText } from "../domain/form";
import { References } from "../domain/references";
import { InvalidContent } from "../domain/errors";
import { readForm, routeId, runRoute } from "../http/route.server";
import { listPageSize, pageRows } from "../http/pagination";
import { SampleBadge } from "../components/provenance";
import { sourceVideoIdSchema } from "../domain/ids";
import type { Route } from "./+types/references";

export function loader({ request, context }: Route.LoaderArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const candidate = new URL(request.url).searchParams.get("before");
      const before = candidate === null ? undefined : yield* routeId(sourceVideoIdSchema, candidate);
      const references = yield* References;
      const rows = yield* references.listWithCurrentAnalysis(access, listPageSize + 1, before);
      const page = pageRows(rows, ({ source }) => source.id);
      const items = page.items.map(({ source, analysis }) => ({
        source: { id: source.id, title: source.title, createdAt: source.createdAt },
        analysis: analysis ? { version: analysis.version, origin: analysis.origin } : null,
      }));
      return { items, before, older: page.older };
    }),
  );
}

export function action({ request, context }: Route.ActionArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const references = yield* References;
      const form = yield* readForm(request);
      if (formText(form, "intent") === "sample") {
        const source = yield* references.createSource(access, { title: "Sample: under-eye patches reference" });
        yield* references.appendAnalysisVersion(access, source.id, null, {
          schemaVersion: 2,
          origin: "fixture",
          modelId: null,
          promptVersion: null,
          settings: null,
          content: sampleAnalysis,
        });
        return redirect(`/references/${source.id}`);
      }
      if (formText(form, "intent") !== "create") return yield* new InvalidContent({ message: "Unknown action" });
      const values = { title: formText(form, "title"), sourceUrl: formText(form, "sourceUrl") };
      const parsed = sourceVideoInputSchema.safeParse({
        title: values.title.trim(),
        sourceUrl: values.sourceUrl.trim() || undefined,
      });
      if (!parsed.success) {
        const fieldError = (field: "title" | "sourceUrl", fallback: string) => {
          const issues = parsed.error.issues.filter((issue) => issue.path[0] === field);
          return issues.some((issue) => issue.message === STORABLE_TEXT_MESSAGE)
            ? STORABLE_TEXT_MESSAGE
            : issues.length
              ? fallback
              : "";
        };
        return data(
          {
            values,
            errors: {
              title: fieldError("title", "Enter a title."),
              sourceUrl: fieldError("sourceUrl", "Enter a valid URL."),
            },
          },
          { status: 400 },
        );
      }
      const source = yield* references.createSource(access, parsed.data);
      return redirect(`/references/${source.id}`);
    }),
  );
}

export default function ReferencesPage({ loaderData, actionData }: Route.ComponentProps) {
  const busy = useNavigation().state === "submitting";
  return (
    <main>
      <h1>Reference library</h1>
      <p>
        Analyze references independently of any product. Upload a video after saving a reference. Analysis uses sample
        data for the sample reference. Upload your own video up to 3 minutes long for AI analysis.
      </p>
      <Form method="post">
        <input type="hidden" name="intent" value="sample" />
        <button disabled={busy}>Add sample reference</button>
      </Form>
      {loaderData.items.length ? (
        <ul className="record-list">
          {loaderData.items.map(({ source, analysis }) => (
            <li key={source.id}>
              <Link to={`/references/${source.id}`}>{source.title}</Link>{" "}
              {analysis && <SampleBadge origin={analysis.origin} />}
              <p className="muted">
                Created {source.createdAt} · {analysis ? `Saved analysis v${analysis.version}` : "No analysis yet"}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p>No references yet. Try a sample or save a reference below.</p>
      )}
      <nav aria-label="Reference pages">
        {loaderData.older && <Link to={`?before=${loaderData.older}`}>Show older</Link>}
        {loaderData.before && <Link to="/references">Back to newest</Link>}
      </nav>
      <section>
        <h2>Add a reference</h2>
        <p>Save a title and optional source link, then upload your video on the reference page.</p>
        <Form method="post">
          <input type="hidden" name="intent" value="create" />
          <div className="field">
            <label htmlFor="title">Title *</label>
            <input
              id="title"
              name="title"
              required
              defaultValue={actionData?.values.title}
              aria-invalid={Boolean(actionData?.errors.title)}
              aria-describedby={actionData?.errors.title ? "title-error" : undefined}
            />
            {actionData?.errors.title && (
              <p id="title-error" className="field-error">
                {actionData.errors.title}
              </p>
            )}
          </div>
          <div className="field">
            <label htmlFor="sourceUrl">Source URL (optional)</label>
            <input
              id="sourceUrl"
              name="sourceUrl"
              defaultValue={actionData?.values.sourceUrl}
              aria-invalid={Boolean(actionData?.errors.sourceUrl)}
              aria-describedby={actionData?.errors.sourceUrl ? "sourceUrl-error" : undefined}
            />
            {actionData?.errors.sourceUrl && (
              <p id="sourceUrl-error" className="field-error">
                {actionData.errors.sourceUrl}
              </p>
            )}
          </div>
          <button disabled={busy}>Save reference</button>
        </Form>
      </section>
    </main>
  );
}
