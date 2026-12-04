import { Effect } from "effect";
import { Form, Link, redirect, useNavigation } from "react-router";
import { SampleBadge } from "../components/provenance";
import { sampleProductV2 } from "../domain/fixtures";
import { Products } from "../domain/products";
import { InvalidContent } from "../domain/errors";
import { formText } from "../domain/form";
import { readForm, routeId, runRoute } from "../http/route.server";
import { listPageSize, pageRows } from "../http/pagination";
import { productIdSchema } from "../domain/ids";
import type { Route } from "./+types/products";

export function loader({ request, context }: Route.LoaderArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const candidate = new URL(request.url).searchParams.get("before");
      const before = candidate === null ? undefined : yield* routeId(productIdSchema, candidate);
      const products = yield* Products;
      const rows = yield* products.listCurrent(access, listPageSize + 1, before);
      const page = pageRows(rows, ({ product }) => product.id);
      const items = page.items.map(({ product, version }) => ({
        head: { id: product.id },
        version: {
          name: version.content.name,
          brand: version.content.brand,
          category: version.content.category,
          version: version.version,
          origin: version.origin,
        },
      }));
      return { items, before, older: page.older };
    }),
  );
}

export function action({ request, context }: Route.ActionArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const form = yield* readForm(request);
      if (formText(form, "intent") !== "sample") return yield* new InvalidContent({ message: "Unknown action" });
      const products = yield* Products;
      const version = yield* products.create(access, {
        schemaVersion: 2,
        origin: "fixture",
        content: sampleProductV2,
      });
      return redirect(`/products/${version.productId}`);
    }),
  );
}

export default function ProductsPage({ loaderData }: Route.ComponentProps) {
  const busy = useNavigation().state === "submitting";
  return (
    <main>
      <h1>Products</h1>
      <p>Save the facts an affiliate can use. Product profiles are entered manually.</p>
      <div className="actions">
        <Link className="button-link" to="/products/new">
          Add product
        </Link>
        <Form method="post">
          <input type="hidden" name="intent" value="sample" />
          <button disabled={busy}>Add sample product</button>
        </Form>
      </div>
      {loaderData.items.length ? (
        <ul className="record-list">
          {loaderData.items.map(({ head, version }) => (
            <li key={head.id}>
              <Link to={`/products/${head.id}`}>{version.name}</Link> <SampleBadge origin={version.origin} />
              <p>
                {version.brand} · {version.category} · v{version.version}
              </p>
              <Link to={`/briefs/new?productId=${head.id}`}>Create sample brief</Link>
            </li>
          ))}
        </ul>
      ) : (
        <p>No products yet. Add your product or explore a sample.</p>
      )}
      <nav aria-label="Product pages">
        {loaderData.older && <Link to={`?before=${loaderData.older}`}>Show older</Link>}
        {loaderData.before && <Link to="/products">Back to newest</Link>}
      </nav>
    </main>
  );
}
