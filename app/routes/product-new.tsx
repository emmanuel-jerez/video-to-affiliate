import { Effect } from "effect";
import { data, Link, redirect } from "react-router";
import { ProductEditor } from "../components/product-editor";
import { parseProductForm } from "../domain/product-form";
import { productFormValues } from "../domain/product-form-values";
import { Products } from "../domain/products";
import { readForm, runRoute } from "../http/route.server";
import type { Route } from "./+types/product-new";

export function action({ request, context }: Route.ActionArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const parsed = parseProductForm(yield* readForm(request));
      if (!parsed.success) return data({ values: parsed.values, errors: parsed.errors }, { status: 400 });
      const products = yield* Products;
      const version = yield* products.create(access, {
        schemaVersion: 2,
        origin: "user",
        content: parsed.content,
      });
      return redirect(`/products/${version.productId}`);
    }),
  );
}

export default function ProductNew({ actionData }: Route.ComponentProps) {
  return (
    <main>
      <Link to="/products">← Products</Link>
      <h1>Add product</h1>
      <ProductEditor values={actionData?.values ?? productFormValues()} errors={actionData?.errors ?? {}} />
    </main>
  );
}
