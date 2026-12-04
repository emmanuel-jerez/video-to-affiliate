import { briefGenerationOptionsSchema } from "../domain/contracts";
import { briefOptionsFromForm, briefOptionsDigest } from "../domain/brief-generation-options";
import { Effect } from "effect";
import { data, redirect } from "react-router";
import { Briefs } from "../domain/briefs";
import { Products } from "../domain/products";
import { References } from "../domain/references";
import { briefIdSchema, briefVersionIdSchema } from "../domain/ids";
import { InvalidContent, NotFound } from "../domain/errors";
import { Jobs } from "../domain/jobs";
import { canRequestBriefAfter } from "../domain/analysis-request";
import { formText } from "../domain/form";
import { briefGenerationFields } from "../domain/brief-form-values";
import { readForm, routeId, runRoute } from "./route.server";
import { startBrief } from "./start-brief.server";
import { listPageSize, pageRows } from "./pagination";
import { sourceLink } from "./source-link.server";
import type { Route } from "../routes/+types/brief";

export function action({ context, params, request }: Route.ActionArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const id = yield* routeId(briefIdSchema, params.briefId);
      const form = yield* readForm(request);
      if (formText(form, "intent") !== "regenerate") return yield* new InvalidContent({ message: "Unknown action" });
      const expected = yield* routeId(briefVersionIdSchema, formText(form, "expectedCurrentVersionId"));
      const briefs = yield* Briefs;
      const { version } = yield* briefs.getCurrent(access, id);
      if (version.id !== expected)
        return data(
          { error: "The brief changed. Reload the current brief before generating again.", reload: true },
          { status: 409 },
        );
      const jobs = yield* Jobs;
      const latest = yield* jobs.latestForBrief(access, id);
      if (latest?.status === "queued" || latest?.status === "running") return redirect(`/jobs/${latest.id}`);
      const fields = briefOptionsFromForm(form);
      const { adCode, creatorType } = briefGenerationFields(version.content);
      const optionsResult = briefGenerationOptionsSchema.safeParse({
        ...fields,
        adCode,
        creatorType,
      });
      if (!optionsResult.success)
        return data({ error: "Remove unsupported characters from the offer.", reload: false }, { status: 400 });
      const options = optionsResult.data;
      const products = yield* Products;
      const savedProduct = yield* products.getVersion(access, version.productVersionId);
      const currentProduct = yield* products
        .getCurrent(access, savedProduct.productId)
        .pipe(Effect.catchTag("NotFound", () => Effect.succeed(null)));
      if (currentProduct === null)
        return data(
          {
            error:
              "The product is archived. It must be restored before generating again. There is no restore option in the app yet.",
            reload: false,
          },
          { status: 409 },
        );
      const { version: product } = currentProduct;
      const previous = yield* jobs.latestForBrief(access, id, {
        briefVersionId: expected,
        productVersionId: product.id,
        options,
      });
      if (previous && !canRequestBriefAfter(previous)) return redirect(`/jobs/${previous.id}`);
      const { job, created } = yield* jobs.create(access, {
        kind: "generate_brief",
        briefId: id,
        briefVersionId: expected,
        analysisVersionId: version.analysisVersionId,
        productVersionId: product.id,
        options,
        idempotencyKey: `regenerate:${id}:${expected}:${product.id}:${briefOptionsDigest(options)}${previous ? `:after:${previous.id}` : ""}`,
      });
      if (created) yield* startBrief(access, job);
      return redirect(`/jobs/${job.id}`);
    }),
  );
}

export function loader({ context, params, request }: Route.LoaderArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const briefs = yield* Briefs;
      const products = yield* Products;
      const references = yield* References;
      const id = yield* routeId(briefIdSchema, params.briefId);
      const search = new URL(request.url).searchParams;
      const selected = search.get("version");
      if (
        selected !== null &&
        (!/^[1-9]\d*$/u.test(selected) || !Number.isSafeInteger(Number(selected)) || Number(selected) > 2147483647)
      )
        return yield* new NotFound();
      const cursor = search.get("before");
      const before = cursor === null ? undefined : yield* routeId(briefVersionIdSchema, cursor);
      const [{ brief: head, version: current }, versions, historical] = yield* Effect.all(
        [
          briefs.getCurrent(access, id),
          briefs.listVersions(access, id, listPageSize + 1, before),
          selected === null ? Effect.succeed(null) : briefs.getVersionByNumber(access, id, Number(selected)),
        ],
        { concurrency: 3 },
      );
      const version = historical ?? current;
      const sourceRead = (() => {
        switch (version.content.schemaVersion) {
          case 1:
          case 2:
            return Effect.succeed(null);
          case 3:
            return references.getSourceForAnalysisVersion(access, version.analysisVersionId);
          default:
            return Effect.die(version.content satisfies never);
        }
      })();
      const [analysis, product, source] = yield* Effect.all(
        [
          references.getAnalysisVersion(access, version.analysisVersionId),
          products.getVersion(access, version.productVersionId),
          sourceRead,
        ],
        { concurrency: 3 },
      );
      const history = pageRows(versions, (row) => row.id);
      return {
        head,
        exampleUrl: sourceLink(source?.sourceUrl),
        version,
        analysis,
        product,
        history,
        hasBefore: before !== undefined,
        isHistorical: version.id !== current.id,
      };
    }),
  );
}
