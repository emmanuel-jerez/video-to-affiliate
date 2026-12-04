import { Effect } from "effect";
import { Link } from "react-router";
import { SampleBadge } from "../components/provenance";
import { Briefs } from "../domain/briefs";
import { routeId, runRoute } from "../http/route.server";
import { listPageSize, pageRows } from "../http/pagination";
import { briefIdSchema } from "../domain/ids";
import type { Route } from "./+types/briefs";

export function loader({ request, context }: Route.LoaderArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const candidate = new URL(request.url).searchParams.get("before");
      const before = candidate === null ? undefined : yield* routeId(briefIdSchema, candidate);
      const briefs = yield* Briefs;
      const current = yield* briefs.listCurrent(access, listPageSize + 1, before);
      const page = pageRows(current, ({ brief }) => brief.id);
      const items = page.items.map(({ brief, version }) => ({
        head: { id: brief.id, updatedAt: brief.updatedAt },
        version: {
          title: version.content.overview.product,
          concept: version.content.conceptName ?? version.content.overview.visualConcept,
          version: version.version,
          origin: version.origin,
        },
      }));
      return { items, before, older: page.older };
    }),
  );
}

export default function BriefsPage({ loaderData }: Route.ComponentProps) {
  return (
    <main>
      <h1>Briefs</h1>
      <p>Review the reference and adapted scenes together.</p>
      <Link className="button-link" to="/briefs/new">
        Create sample brief
      </Link>
      {loaderData.items.length ? (
        <ul className="record-list">
          {loaderData.items.map(({ head, version }) => (
            <li key={head.id}>
              <Link to={`/briefs/${head.id}`}>{version.title}</Link> <SampleBadge origin={version.origin} />
              <p>{version.concept}</p>
              <p className="muted">
                Updated {head.updatedAt} · v{version.version}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p>No briefs yet. Choose a reference and product to create a sample.</p>
      )}
      <nav aria-label="Brief pages">
        {loaderData.older && <Link to={`?before=${loaderData.older}`}>Show older</Link>}
        {loaderData.before && <Link to="/briefs">Back to newest</Link>}
      </nav>
    </main>
  );
}
