import { briefGenerationOptionsSchema } from "../domain/contracts";
import { briefOptionsFromForm } from "../domain/brief-generation-options";
import { Effect } from "effect";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { z } from "zod";
import { sampleBriefFor, isSampleBriefPair } from "../domain/fixtures";
import { Jobs } from "../domain/jobs";
import { canRequestBriefAfter } from "../domain/analysis-request";
import { startBrief } from "../http/start-brief.server";
import { Briefs } from "../domain/briefs";
import { Products } from "../domain/products";
import { References } from "../domain/references";
import { formText } from "../domain/form";
import { readForm, routeId, runRoute } from "../http/route.server";
import { briefOptionLimit } from "../http/pagination";
import { originLabel, OriginLabel } from "../components/provenance";
import type { Route } from "./+types/brief-new";
import { analysisVersionIdSchema, productIdSchema } from "../domain/ids";

const selectionSchema = z.object({ analysisVersionId: analysisVersionIdSchema, productId: productIdSchema });

export function loader({ request, context }: Route.LoaderArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const productService = yield* Products;
      const referenceService = yield* References;
      const [analyses, currentProducts] = yield* Effect.all(
        [
          referenceService.listCurrentAnalyses(access, briefOptionLimit),
          productService.listCurrent(access, briefOptionLimit),
        ],
        { concurrency: 2 },
      );
      const products = currentProducts.map(({ product, version }) => ({
        id: product.id,
        name: version.content.name,
        version: version.version,
        origin: version.origin,
      }));
      const search = new URL(request.url).searchParams;
      const analysisSelection = search.get("analysisVersionId") ?? analyses[0]?.version.id ?? "";
      const selectedAnalysisVersionId = analysisSelection
        ? yield* routeId(analysisVersionIdSchema, analysisSelection)
        : "";
      const productSelection = search.get("productId") ?? products[0]?.id ?? "";
      const selectedProductId = productSelection ? yield* routeId(productIdSchema, productSelection) : "";
      const [selectedAnalysis, selectedProduct] = yield* Effect.all(
        [
          selectedAnalysisVersionId && !analyses.some(({ version }) => version.id === selectedAnalysisVersionId)
            ? referenceService.getAnalysisVersion(access, selectedAnalysisVersionId)
            : Effect.succeed(null),
          selectedProductId && !products.some((product) => product.id === selectedProductId)
            ? productService.getCurrent(access, selectedProductId)
            : Effect.succeed(null),
        ],
        { concurrency: 2 },
      );
      if (selectedAnalysis) {
        analyses.push({
          title: "Saved analysis",
          version: { id: selectedAnalysis.id, version: selectedAnalysis.version, origin: selectedAnalysis.origin },
        });
      }
      if (selectedProduct) {
        const { product, version } = selectedProduct;
        products.push({ id: product.id, name: version.content.name, version: version.version, origin: version.origin });
      }
      return { analyses, products, selectedAnalysisVersionId, selectedProductId };
    }),
  );
}

export function action({ request, context }: Route.ActionArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const form = yield* readForm(request);
      const values = {
        analysisVersionId: formText(form, "analysisVersionId"),
        productId: formText(form, "productId"),
        ...briefOptionsFromForm(form),
      };
      const parsed = selectionSchema.safeParse(values);
      if (!parsed.success) return data({ error: "Select a saved analysis and a product.", values }, { status: 400 });
      const optionsResult = briefGenerationOptionsSchema.safeParse(values);
      if (!optionsResult.success)
        return data({ error: "Remove unsupported characters from generation options.", values }, { status: 400 });
      const options = optionsResult.data;
      const briefService = yield* Briefs;
      const productService = yield* Products;
      const referenceService = yield* References;
      const [analysis, { version: product }] = yield* Effect.all(
        [
          referenceService.getAnalysisVersion(access, parsed.data.analysisVersionId),
          productService.getCurrent(access, parsed.data.productId),
        ],
        { concurrency: 2 },
      );
      if (!isSampleBriefPair(analysis.content, product.content)) {
        const jobs = yield* Jobs;
        const latest = yield* jobs.latestForBriefInputs(access, analysis.id, product.id);
        if (latest && !canRequestBriefAfter(latest)) return redirect(`/jobs/${latest.id}`);
        const key = `brief:${analysis.id}:${product.id}${latest ? `:after:${latest.id}` : ""}`;
        const { job, created } = yield* jobs.create(access, {
          kind: "generate_brief",
          analysisVersionId: analysis.id,
          productVersionId: product.id,
          idempotencyKey: key,
          options,
        });
        if (created) yield* startBrief(access, job);
        return redirect(`/jobs/${job.id}`);
      }
      const version = yield* briefService.create(access, {
        schemaVersion: 3,
        origin: "fixture",
        modelId: null,
        promptVersion: null,
        settings: null,
        analysisVersionId: analysis.id,
        productVersionId: product.id,
        options,
        content: sampleBriefFor(analysis.content, product.content, options),
      });
      return redirect(`/briefs/${version.briefId}`);
    }),
  );
}

export default function BriefNew({ loaderData, actionData }: Route.ComponentProps) {
  const busy = useNavigation().state === "submitting";
  return (
    <main>
      <Link to="/briefs">← Briefs</Link>
      <h1>Create brief</h1>
      <aside className="sample-notice">
        Generate a filming brief from saved product facts and reference structure. The exact sample pair uses a
        hand-written fixture without calling AI. Review generated briefs before sharing them with creators.
      </aside>
      {!loaderData.analyses.length && (
        <p>
          No saved analysis yet. <Link to="/references">Add a sample reference</Link> to explore the flow.
        </p>
      )}
      {!loaderData.products.length && (
        <p>
          No products yet. <Link to="/products">Add a product</Link> first.
        </p>
      )}
      {loaderData.analyses.length > 0 && loaderData.products.length > 0 && (
        <Form method="post">
          {actionData?.error && <p role="alert">{actionData.error}</p>}
          <div className="field">
            <label htmlFor="analysisVersionId">Saved analysis version</label>
            <select
              id="analysisVersionId"
              name="analysisVersionId"
              required
              defaultValue={actionData?.values.analysisVersionId ?? loaderData.selectedAnalysisVersionId}
            >
              {loaderData.analyses.map(({ title, version }) => (
                <option key={version.id} value={version.id}>
                  {title} · v{version.version} · {originLabel(version.origin)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="productId">Product (current version)</label>
            <select
              id="productId"
              name="productId"
              required
              defaultValue={actionData?.values.productId ?? loaderData.selectedProductId}
            >
              {loaderData.products.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name} · v{product.version} · {originLabel(product.origin)}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="adCode">Ad code</label>
            <textarea
              id="adCode"
              name="adCode"
              rows={1}
              placeholder="AD-CODE"
              defaultValue={actionData?.values.adCode ?? ""}
            />
          </div>
          <div className="field">
            <label htmlFor="creatorType">Creator type</label>
            <textarea
              id="creatorType"
              name="creatorType"
              rows={1}
              placeholder="CreatorType"
              defaultValue={actionData?.values.creatorType ?? ""}
            />
          </div>
          <div className="field">
            <label htmlFor="offer">Offer / discount (optional, exact wording)</label>
            <textarea id="offer" name="offer" rows={2} defaultValue={actionData?.values.offer ?? ""} />
          </div>
          <label>
            <input
              type="checkbox"
              name="allowOnScreenText"
              defaultChecked={actionData?.values.allowOnScreenText ?? false}
            />{" "}
            Allow on-screen text suggestions
          </label>
          <button disabled={busy}>{busy ? "Creating…" : "Create brief"}</button>
        </Form>
      )}
      <p>
        Each brief keeps the exact analysis and product versions it uses. <OriginLabel origin="fixture" /> is labeled
        throughout.
      </p>
    </main>
  );
}
