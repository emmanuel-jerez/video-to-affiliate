import { Context, Effect, Layer } from "effect";
import { randomUUID } from "node:crypto";
import { checkAnalysisReferences, checkAnalysisTiming, checkBriefReferences } from "../app/domain/contracts";
import { InvalidContent, NotFound, VersionConflict } from "../app/domain/errors";
import { Products } from "../app/domain/products";
import { References } from "../app/domain/references";
import { Briefs } from "../app/domain/briefs";
import { MediaStore, MediaStoreConfigurationError } from "../app/domain/media-store";
import { Jobs } from "../app/domain/jobs";
import { JobRecovery } from "../app/domain/job-recovery";
import { ShareLinks } from "../app/domain/share-links";
import { Workspaces } from "../app/domain/workspaces";
import { workspacesTestLayer } from "./workspaces-test-layer";
import { input, stored, issues } from "../app/domain/persistence.server";
import { jobIdSchema, sourceVideoIdSchema } from "../app/domain/ids";
import type { DomainServices } from "../app/http/route.server";
import {
  analysisSchema,
  analysisVersionInputSchema,
  analysisVersionSchema,
  briefSchema,
  briefVersionInputSchema,
  briefVersionSchema,
  productSchema,
  productVersionInputSchema,
  productVersionSchema,
  sourceVideoInputSchema,
  sourceVideoSchema,
  type AccessContext,
  type Analysis,
  type AnalysisVersion,
  type Brief,
  type CurrentBrief,
  type BriefVersion,
  type BriefVersionInput,
  type CurrentProduct,
  type ProductVersion,
  type SourceVideo,
} from "../app/domain/records";
import type {
  ProductId,
  ProductVersionId,
  SourceVideoId,
  AnalysisId,
  AnalysisVersionId,
  BriefId,
  BriefVersionId,
} from "../app/domain/ids";

export const domainTestLayer = Layer.effectContext(
  Effect.gen(function* () {
    const products = new Map<ProductId, CurrentProduct>();
    const productVersions = new Map<ProductVersionId, ProductVersion>();
    const sources = new Map<SourceVideoId, SourceVideo>();
    const analyses = new Map<AnalysisId, Analysis>();
    const analysisVersions = new Map<AnalysisVersionId, AnalysisVersion>();
    const briefs = new Map<BriefId, CurrentBrief>();
    const briefVersions = new Map<BriefVersionId, BriefVersion>();
    const get = <Id extends string, A extends { workspaceId: string }>(
      map: Map<Id, A>,
      access: AccessContext,
      id: NoInfer<Id>,
    ) =>
      Effect.suspend(() => {
        const row = map.get(id);
        return !row || row.workspaceId !== access.workspaceId || ("archivedAt" in row && row.archivedAt)
          ? Effect.fail(new NotFound())
          : Effect.succeed(row);
      });
    const base = (access: AccessContext) => ({
      id: randomUUID(),
      workspaceId: access.workspaceId,
      createdAt: new Date(),
    });
    const head = (access: AccessContext) => ({
      ...base(access),
      currentVersionId: null,
      versionCounter: 0,
      updatedAt: new Date(),
      archivedAt: null,
    });
    const list = Effect.fn("Test.list")(function* <
      Id extends string,
      A extends {
        id: Id;
        workspaceId: string;
        archivedAt: string | null;
        createdAt: string;
        updatedAt: string;
      },
    >(
      map: Map<Id, A>,
      access: AccessContext,
      limit: number,
      before?: NoInfer<Id>,
      sort: "createdAt" | "updatedAt" = "createdAt",
    ) {
      const cursor = before === undefined ? undefined : map.get(before);
      if (before !== undefined && (!cursor || cursor.workspaceId !== access.workspaceId)) return yield* new NotFound();
      return [...map.values()]
        .filter(
          (row) =>
            row.workspaceId === access.workspaceId &&
            !row.archivedAt &&
            (!cursor || row[sort] < cursor[sort] || (row[sort] === cursor[sort] && row.id < cursor.id)),
        )
        .sort((a, b) => b[sort].localeCompare(a[sort]) || b.id.localeCompare(a.id))
        .slice(0, limit);
    });
    const prepareBrief = (access: AccessContext, value: BriefVersionInput) =>
      Effect.gen(function* () {
        const parsed = yield* input(briefVersionInputSchema, value);
        const analysis = yield* get(analysisVersions, access, parsed.analysisVersionId);
        const product = yield* get(productVersions, access, parsed.productVersionId);
        yield* issues(checkBriefReferences(parsed.content, analysis.content, product.content));
        return parsed;
      });
    const saveBrief = (access: AccessContext, brief: Brief, parsed: BriefVersionInput) =>
      Effect.gen(function* () {
        const version = yield* stored(briefVersionSchema, {
          ...base(access),
          ...parsed,
          briefId: brief.id,
          version: brief.versionCounter + 1,
          createdBy: access.clerkUserId,
        });
        briefVersions.set(version.id, version);
        briefs.set(brief.id, {
          ...brief,
          currentVersionId: version.id,
          versionCounter: version.version,
          updatedAt: new Date().toISOString(),
        });
        return version;
      });
    const productService = Products.of({
      create: (access, value) =>
        Effect.gen(function* () {
          const parsed = yield* input(productVersionInputSchema, value);
          const product = yield* stored(productSchema, head(access));
          const version = yield* stored(productVersionSchema, {
            ...base(access),
            ...parsed,
            productId: product.id,
            version: 1,
            createdBy: access.clerkUserId,
          });
          products.set(product.id, { ...product, currentVersionId: version.id, versionCounter: 1 });
          productVersions.set(version.id, version);
          return version;
        }),
      append: (access, id, expected, value) =>
        Effect.gen(function* () {
          const product = yield* get(products, access, id);
          if (product.currentVersionId !== expected) return yield* new VersionConflict();
          const parsed = yield* input(productVersionInputSchema, value);
          const version = yield* stored(productVersionSchema, {
            ...base(access),
            ...parsed,
            productId: id,
            version: product.versionCounter + 1,
            createdBy: access.clerkUserId,
          });
          productVersions.set(version.id, version);
          products.set(id, {
            ...product,
            currentVersionId: version.id,
            versionCounter: version.version,
            updatedAt: new Date().toISOString(),
          });
          return version;
        }),
      getCurrent: (access, id) =>
        Effect.gen(function* () {
          const product = yield* get(products, access, id);
          return { product, version: yield* get(productVersions, access, product.currentVersionId) };
        }),
      getVersion: (access, id) => get(productVersions, access, id),
      listCurrent: Effect.fn("Test.Products.listCurrent")(function* (access, limit, before) {
        return (yield* list(products, access, limit, before)).flatMap((product) => {
          const version = productVersions.get(product.currentVersionId);
          return version ? [{ product, version }] : [];
        });
      }),
    });
    const withAnalysis = (source: SourceVideo) => {
      const analysis = [...analyses.values()].find(
        (row) => row.workspaceId === source.workspaceId && row.sourceVideoId === source.id && !row.archivedAt,
      );
      return {
        source,
        analysis: analysis?.currentVersionId ? (analysisVersions.get(analysis.currentVersionId) ?? null) : null,
      };
    };
    const referenceService = References.of({
      createSource: (access, value) =>
        Effect.gen(function* () {
          const parsed = yield* input(sourceVideoInputSchema, value);
          const source = yield* stored(sourceVideoSchema, {
            ...base(access),
            ...parsed,
            sourceUrl: parsed.sourceUrl ?? null,
            blobPathname: null,
            contentType: null,
            sizeBytes: null,
            durationMs: null,
            mediaMetadata: null,
            status: "awaiting_upload",
            updatedAt: new Date(),
            archivedAt: null,
          });
          sources.set(source.id, source);
          return source;
        }),
      getSourceForAnalysisVersion: (access, id) =>
        Effect.gen(function* () {
          const version = yield* get(analysisVersions, access, id);
          const head = yield* get(analyses, access, version.analysisId);
          return yield* get(sources, access, head.sourceVideoId);
        }),
      getSource: (access, id) => get(sources, access, id),
      markUploaded: (access, id, media) =>
        Effect.gen(function* () {
          const source = yield* get(sources, access, id);
          if (
            [...analyses.values()].some(
              (analysis) =>
                analysis.workspaceId === access.workspaceId && analysis.sourceVideoId === id && !analysis.archivedAt,
            )
          )
            return yield* new InvalidContent({ message: "A reference with an analysis cannot accept an upload" });
          if (source.status === "uploaded") {
            if (
              source.blobPathname !== media.pathname ||
              source.contentType !== media.contentType ||
              source.sizeBytes !== media.sizeBytes
            )
              return yield* new InvalidContent({ message: "Different upload" });
            return source;
          }
          const uploaded: SourceVideo = {
            ...source,
            status: "uploaded",
            blobPathname: media.pathname,
            contentType: media.contentType,
            sizeBytes: media.sizeBytes,
          };
          sources.set(id, uploaded);
          return uploaded;
        }),
      getWithCurrentAnalysis: Effect.fn("Test.References.getWithCurrentAnalysis")(function* (access, value) {
        const id = yield* input(sourceVideoIdSchema, value);
        return withAnalysis(yield* get(sources, access, id));
      }),
      listWithCurrentAnalysis: Effect.fn("Test.References.listWithCurrentAnalysis")(function* (access, limit, before) {
        return (yield* list(sources, access, limit, before)).map((source) => {
          const { analysis } = withAnalysis(source);
          return {
            source,
            analysis: analysis ? { id: analysis.id, version: analysis.version, origin: analysis.origin } : null,
          };
        });
      }),
      listCurrentAnalyses: Effect.fn("Test.References.listCurrentAnalyses")((access, limit) =>
        Effect.sync(() => {
          const rows = [...sources.values()].filter((row) => row.workspaceId === access.workspaceId && !row.archivedAt);
          return rows
            .flatMap((source) => {
              const { analysis } = withAnalysis(source);
              return analysis ? [{ title: source.title, analysis }] : [];
            })
            .sort(
              (a, b) =>
                b.analysis.createdAt.localeCompare(a.analysis.createdAt) || b.analysis.id.localeCompare(a.analysis.id),
            )
            .slice(0, limit)
            .map(({ title, analysis }) => ({
              title,
              version: {
                id: analysis.id,
                version: analysis.version,
                origin: analysis.origin,
              },
            }));
        }),
      ),
      appendAnalysisVersion: (access, sourceVideoId, expected, value) =>
        Effect.gen(function* () {
          yield* get(sources, access, sourceVideoId);
          const parsed = yield* input(analysisVersionInputSchema, value);
          yield* issues(checkAnalysisTiming(parsed.content));
          yield* issues(checkAnalysisReferences(parsed.content));
          if (parsed.content.scenes.some((scene) => scene.referenceFrameArtifactIds.length))
            return yield* new InvalidContent({ message: "Invalid reference frame artifacts" });
          const analysis =
            [...analyses.values()].find(
              (row) => row.workspaceId === access.workspaceId && row.sourceVideoId === sourceVideoId && !row.archivedAt,
            ) ?? (yield* stored(analysisSchema, { ...head(access), sourceVideoId }));
          if (analysis.currentVersionId !== expected) return yield* new VersionConflict();
          const version = yield* stored(analysisVersionSchema, {
            ...base(access),
            ...parsed,
            analysisId: analysis.id,
            version: analysis.versionCounter + 1,
            createdBy: access.clerkUserId,
          });
          analysisVersions.set(version.id, version);
          analyses.set(analysis.id, {
            ...analysis,
            currentVersionId: version.id,
            versionCounter: version.version,
            updatedAt: new Date().toISOString(),
          });
          return version;
        }),
      getAnalysisForSource: () => Effect.die(new Error("Unused by route tests")),
      getAnalysisVersion: (access, id) => get(analysisVersions, access, id),
    });
    const briefService = Briefs.of({
      create: (access, value) =>
        Effect.gen(function* () {
          const parsed = yield* prepareBrief(access, value);
          return yield* saveBrief(
            access,
            yield* stored(briefSchema, { ...head(access), approvedVersionId: null }),
            parsed,
          );
        }),
      append: Effect.fn("Test.Briefs.append")(function* (access, id, expected, value) {
        const brief = yield* get(briefs, access, id);
        if (brief.currentVersionId !== expected) return yield* new VersionConflict();
        return yield* saveBrief(access, brief, yield* prepareBrief(access, value));
      }),
      getCurrent: (access, id) =>
        Effect.gen(function* () {
          const brief = yield* get(briefs, access, id);
          return { brief, version: yield* get(briefVersions, access, brief.currentVersionId) };
        }),
      getVersion: (access, id) => get(briefVersions, access, id),
      getVersionByNumber: Effect.fn("Test.Briefs.getVersionByNumber")(function* (access, id, number) {
        yield* get(briefs, access, id);
        const version = [...briefVersions.values()].find(
          (row) => row.workspaceId === access.workspaceId && row.briefId === id && row.version === number,
        );
        return version ? version : yield* new NotFound();
      }),
      listVersions: Effect.fn("Test.Briefs.listVersions")(function* (access, id, limit, before) {
        yield* get(briefs, access, id);
        const cursor = before === undefined ? undefined : yield* get(briefVersions, access, before);
        if (cursor && cursor.briefId !== id) return yield* new NotFound();
        return [...briefVersions.values()]
          .filter(
            (row) =>
              row.workspaceId === access.workspaceId && row.briefId === id && (!cursor || row.version < cursor.version),
          )
          .sort((a, b) => b.version - a.version)
          .slice(0, limit)
          .map(({ id, version, origin, createdAt }) => ({ id, version, origin, createdAt }));
      }),
      listCurrent: Effect.fn("Test.Briefs.listCurrent")(function* (access, limit, before) {
        return (yield* list(briefs, access, limit, before, "updatedAt")).flatMap((brief) => {
          const version = briefVersions.get(brief.currentVersionId);
          return version ? [{ brief, version }] : [];
        });
      }),
    });
    const jobService = Jobs.of({
      latestForBrief: () => Effect.succeed(null),
      latestForBriefInputs: () => Effect.succeed(null),
      latestForSource: () => Effect.succeed(null),
      create: () => Effect.die(new Error("Unused by route tests")),
      get: Effect.fn("Test.Jobs.get")(function* (_access, value) {
        yield* input(jobIdSchema, value);
        return yield* Effect.die(new Error("Unused by route tests"));
      }),
      requesterAccess: () => Effect.die(new Error("Unused by route tests")),
      claim: () => Effect.die(new Error("Unused by route tests")),
      recordStage: () => Effect.die(new Error("Unused by route tests")),
      completeAnalysis: () => Effect.die(new Error("Unused by route tests")),
      completeBrief: () => Effect.die(new Error("Unused by route tests")),
      succeed: () => Effect.die(new Error("Unused by route tests")),
      fail: () => Effect.die(new Error("Unused by route tests")),
      abandonQueued: () => Effect.die(new Error("Unused by route tests")),
      retry: () => Effect.die(new Error("Unused by route tests")),
    });
    const workspaces = yield* Workspaces;
    return Context.make(Products, productService).pipe(
      Context.add(References, referenceService),
      Context.add(Briefs, briefService),
      Context.add(Jobs, jobService),
      Context.add(
        MediaStore,
        MediaStore.of({
          configuration: () => Effect.fail(new MediaStoreConfigurationError({ variable: "BLOB_STORE_ID" })),
          head: () => Effect.fail(new MediaStoreConfigurationError({ variable: "BLOB_STORE_ID" })),
          open: () => Effect.die(new Error("Unused by route tests")),
          issueUploadToken: () => Effect.die(new Error("Unused by route tests")),
          del: () => Effect.die(new Error("Unused by route tests")),
        }),
      ),
      Context.add(JobRecovery, JobRecovery.of({ reconcile: (access, id) => jobService.get(access, id) })),
      Context.add(
        ShareLinks,
        ShareLinks.of({
          create: () => Effect.die(new Error("Unused by route tests")),
          revoke: () => Effect.die(new Error("Unused by route tests")),
          getShared: () => Effect.die(new Error("Unused by route tests")),
        }),
      ),
      Context.add(Workspaces, workspaces),
    );
  }).pipe(Effect.provide(workspacesTestLayer)),
) satisfies Layer.Layer<DomainServices>;
