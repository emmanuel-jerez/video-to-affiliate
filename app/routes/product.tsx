import { Effect } from "effect";
import { data, Link, redirect } from "react-router";
import { ProductEditor } from "../components/product-editor";
import { parseProductForm } from "../domain/product-form";
import { productFormValues } from "../domain/product-form-values";
import { formText } from "../domain/form";
import { Products } from "../domain/products";
import { InvalidContent } from "../domain/errors";
import { readForm, routeId, runRoute } from "../http/route.server";
import type { Route } from "./+types/product";
import { productIdSchema, productVersionIdSchema } from "../domain/ids";

export function loader({ params, context }: Route.LoaderArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const products = yield* Products;
      const { product: head, version } = yield* products.getCurrent(
        access,
        yield* routeId(productIdSchema, params.productId),
      );
      return { head, version };
    }),
  );
}

export function action({ request, params, context }: Route.ActionArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const products = yield* Products;
      const id = yield* routeId(productIdSchema, params.productId);
      yield* products.getCurrent(access, id);
      const form = yield* readForm(request);
      const startingVersion = formText(form, "expectedCurrentVersionId");
      if (!startingVersion) return yield* new InvalidContent({ message: "Missing starting version" });
      const expected = yield* routeId(productVersionIdSchema, startingVersion);
      const started = yield* products.getVersion(access, expected);
      if (started.productId !== id) return yield* new InvalidContent({ message: "Invalid starting version" });
      const parsed = parseProductForm(form, started.content.imageRefs);
      if (!parsed.success) return data({ values: parsed.values, errors: parsed.errors, error: "" }, { status: 400 });
      return yield* products
        .append(access, id, expected, {
          schemaVersion: 2,
          origin: started.origin,
          content: parsed.content,
        })
        .pipe(
          Effect.map(() => redirect(`/products/${id}`)),
          Effect.catchTag("VersionConflict", () =>
            Effect.succeed(
              data(
                { values: parsed.values, errors: {}, error: "Someone else saved first. Reload before saving again." },
                { status: 409 },
              ),
            ),
          ),
        );
    }),
  );
}

export default function Product({ loaderData: { head, version }, actionData }: Route.ComponentProps) {
  return (
    <main>
      <Link to="/products">← Products</Link>
      <h1>{version.content.name}</h1>
      <Link className="button-link" to={`/briefs/new?productId=${head.id}`}>
        Create sample brief
      </Link>
      <h2>Product profile</h2>
      <ProductEditor
        version={version}
        values={actionData?.values ?? productFormValues(version.content)}
        errors={actionData?.errors ?? {}}
        error={actionData?.error ?? ""}
      />
      {actionData?.error && (
        <p>
          <a href={`/products/${head.id}`}>Reload current product</a>
        </p>
      )}
    </main>
  );
}
