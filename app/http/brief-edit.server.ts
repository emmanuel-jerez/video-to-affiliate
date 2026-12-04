import { Effect } from "effect";
import { data, redirect } from "react-router";
import { Briefs } from "../domain/briefs";
import { Products } from "../domain/products";
import { References } from "../domain/references";
import { briefIdSchema, briefVersionIdSchema } from "../domain/ids";
import { InvalidContent, NotFound } from "../domain/errors";
import { briefVersionInputSchema } from "../domain/records";
import { changeBriefForm, parseBriefForm, readBriefForm } from "../domain/brief-form";
import type { BriefFormErrors, BriefFormValues } from "../domain/brief-form-values";
import type { AnalysisContent } from "../domain/contracts";
import { formText } from "../domain/form";
import { readForm, routeId, runRoute } from "./route.server";
import type { Route } from "../routes/+types/brief-edit";

const editorScenes = (scenes: AnalysisContent["scenes"]) =>
  scenes.map(({ referenceFrameArtifactIds: _frames, ...scene }) => scene);

export function loader({ context, params }: Route.LoaderArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const briefs = yield* Briefs;
      const references = yield* References;
      const products = yield* Products;
      const { brief: head, version } = yield* briefs.getCurrent(access, yield* routeId(briefIdSchema, params.briefId));
      const [analysis, product] = yield* Effect.all(
        [
          references.getAnalysisVersion(access, version.analysisVersionId),
          products.getVersion(access, version.productVersionId),
        ],
        { concurrency: 2 },
      );
      return {
        head: { id: head.id },
        version,
        analysis: { content: { scenes: editorScenes(analysis.content.scenes) } },
        product: { claims: product.content.claims },
      };
    }),
  );
}

export function action({ context, params, request }: Route.ActionArgs) {
  return runRoute(context, (access) =>
    Effect.gen(function* () {
      const briefs = yield* Briefs;
      const references = yield* References;
      const products = yield* Products;
      const id = yield* routeId(briefIdSchema, params.briefId);
      yield* briefs.getCurrent(access, id);
      const form = yield* readForm(request);
      const expected = yield* routeId(briefVersionIdSchema, formText(form, "expectedCurrentVersionId"));
      const started = yield* briefs.getVersion(access, expected);
      if (started.briefId !== id) return yield* new NotFound();
      const [analysis, product] = yield* Effect.all(
        [
          references.getAnalysisVersion(access, started.analysisVersionId),
          products.getVersion(access, started.productVersionId),
        ],
        { concurrency: 2 },
      );
      const values = readBriefForm(form, started.content);
      const reply = (values: BriefFormValues, errors: BriefFormErrors = {}, error = "", status = 200) =>
        data(
          {
            values,
            errors,
            error,
            expectedCurrentVersionId: expected,
            revision: crypto.randomUUID(),
            editing: {
              version: started.version,
              schemaVersion: started.content.schemaVersion,
              scenes: editorScenes(analysis.content.scenes),
              claims: product.content.claims,
            },
          },
          { status },
        );
      const intent = formText(form, "intent") || "save";
      if (intent !== "save") {
        if (!changeBriefForm(values, intent)) return yield* new InvalidContent({ message: "Invalid editor action" });
        return reply(values);
      }
      const parsed = parseBriefForm(values, analysis.content, product.content);
      if (!parsed.success) return reply(values, parsed.errors, "Check the highlighted fields.", 400);
      const input = briefVersionInputSchema.safeParse({
        schemaVersion: 3,
        origin: "user_edit",
        content: parsed.content,
        modelId: null,
        promptVersion: null,
        settings: null,
        analysisVersionId: started.analysisVersionId,
        productVersionId: started.productVersionId,
        options: started.options,
      });
      if (!input.success) return yield* new InvalidContent({ message: "Invalid brief version" });
      return yield* briefs.append(access, id, expected, input.data).pipe(
        Effect.map(() => redirect(`/briefs/${id}`)),
        Effect.catchTag("VersionConflict", () =>
          Effect.succeed(reply(values, {}, "Someone else saved first. Reload before saving again.", 409)),
        ),
      );
    }),
  );
}
