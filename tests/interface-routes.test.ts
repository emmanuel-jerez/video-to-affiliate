import { sourceVideoIdSchema } from "../app/domain/ids";
import { Effect } from "effect";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoutesStub, RouterContextProvider } from "react-router";
import { expect, it, vi } from "vitest";

vi.mock("../app/domain/layers.server", async () => {
  const { Effect, Layer, ManagedRuntime } = await import("effect");
  const { domainTestLayer } = await import("./domain-test-layer");
  const runtime = ManagedRuntime.make(domainTestLayer);
  const context = await runtime.runPromise(Effect.context<import("effect").Layer.Success<typeof domainTestLayer>>());
  await runtime.dispose();
  return { domainLayer: Layer.succeedContext(context) };
});

import { accessContext } from "../app/http/access-context";
import ProductsPage from "../app/routes/products";
import BriefsPage from "../app/routes/briefs";
import { Briefs } from "../app/domain/briefs";
import { References as ReferenceService } from "../app/domain/references";
import { Products } from "../app/domain/products";
import { domainLayer } from "../app/domain/layers.server";
import References, { action as addReference, loader as references } from "../app/routes/references";
import ReferencePage, { loader as reference } from "../app/routes/reference";
import { action as addProduct, loader as productList } from "../app/routes/products";
import { action as editProduct, loader as product } from "../app/routes/product";
import BriefNew, { action as createBrief, loader as briefChoices } from "../app/routes/brief-new";
import { loader as brief } from "../app/routes/brief";
import { loader as briefs } from "../app/routes/briefs";
import ProductNew, { action as createProduct } from "../app/routes/product-new";
import { productFormValues } from "../app/domain/product-form-values";
import { sampleProductV2, sampleAnalysis, buildSampleBrief } from "../app/domain/fixtures";

const access = {
  workspaceId: "30000000-0000-4000-8000-000000000001",
  clerkUserId: "user_interface",
  role: "member",
} as const;
function args(path: string, values?: Record<string, string>) {
  const context = new RouterContextProvider();
  context.set(accessContext, access);
  const url = new URL(path, "http://localhost");
  return {
    context,
    url,
    pattern: path,
    params: {},
    request: new Request(url, values ? { method: "POST", body: new URLSearchParams(values) } : {}),
  };
}
function location(response: unknown) {
  if (!(response instanceof Response)) throw new Error("Expected a redirect response");
  expect(response.status).toBe(302);
  return response.headers.get("Location") ?? "";
}

it("walks from a sample reference and product to a saved brief with pinned provenance", async () => {
  const sourcePath = location(await addReference(args("/references", { intent: "sample" })));
  const sourceVideoId = sourcePath.split("/").at(-1) ?? "";
  const detail = await reference({ ...args(sourcePath), params: { sourceVideoId } });
  expect(detail.source.status).toBe("awaiting_upload");
  expect(detail.analysis).toMatchObject({ origin: "fixture", modelId: null, promptVersion: null, settings: null });
  const productPath = location(await addProduct(args("/products", { intent: "sample" })));
  const productId = productPath.split("/").at(-1) ?? "";
  const profile = await product({ ...args(productPath), params: { productId } });
  const choices = await briefChoices(
    args(`/briefs/new?analysisVersionId=${detail.analysis?.id}&productId=${productId}`),
  );
  expect(choices.selectedAnalysisVersionId).toBe(detail.analysis?.id);
  expect(choices.selectedProductId).toBe(productId);
  const Choices = createRoutesStub([{ id: "brief-new", path: "/briefs/new", Component: BriefNew }]);
  const choicesHtml = renderToStaticMarkup(
    createElement(Choices, {
      initialEntries: ["/briefs/new"],
      hydrationData: { loaderData: { "brief-new": choices } },
    }),
  );
  expect(choicesHtml).toContain("Sample: under-eye patches reference · v1 · Sample data</option>");
  expect(choicesHtml).toContain(`${profile.version.content.name} · v1 · Sample data</option>`);
  for (const field of ["adCode", "creatorType", "offer"]) expect(choicesHtml).toContain(`name="${field}"`);
  const optIn = choicesHtml.match(/<input[^>]*name="allowOnScreenText"[^>]*>/u)?.[0];
  expect(optIn).toBeDefined();
  expect(optIn).not.toContain("checked");
  const briefPath = location(
    await createBrief(args("/briefs/new", { analysisVersionId: detail.analysis?.id ?? "", productId })),
  );
  const briefId = briefPath.split("/").at(-1) ?? "";
  const saved = await brief({ ...args(briefPath), params: { briefId } });
  expect(saved.version).toMatchObject({
    origin: "fixture",
    analysisVersionId: detail.analysis?.id,
    productVersionId: profile.version.id,
  });
  expect(saved.version.content.beats).toHaveLength(6);
  expect(saved.version.content.schemaVersion).toBe(3);
  expect(saved.version.content.beats[0]?.visualActions.join(" ")).toContain("Keep your face relaxed and neutral");
  expect((await briefs(args("/briefs"))).items.find((item) => item.head.id === briefId)).toEqual({
    head: { id: briefId, updatedAt: saved.head.updatedAt },
    version: { title: sampleProductV2.name, concept: saved.version.content.conceptName, version: 1, origin: "fixture" },
  });
  expect((await references(args("/references"))).items.find((item) => item.source.id === sourceVideoId)).toEqual({
    source: { id: sourceVideoId, title: "Sample: under-eye patches reference", createdAt: detail.source.createdAt },
    analysis: { version: 1, origin: "fixture" },
  });
});

it("keeps user references without analysis and rejects attempts to attach a sample or use unknown intents", async () => {
  const path = location(
    await addReference(
      args("/references", { intent: "create", title: "My video", sourceUrl: "https://example.com/video" }),
    ),
  );
  const sourceVideoId = path.split("/").at(-1) ?? "";
  expect(await reference({ ...args(path), params: { sourceVideoId } })).toMatchObject({
    source: { title: "My video", status: "awaiting_upload" },
    analysis: null,
  });
  await expect(addReference(args("/references", { intent: "unrecognized" }))).rejects.toMatchObject({
    status: 400,
  });
  await expect(addReference(args("/references", { intent: "attach-sample", sourceVideoId }))).rejects.toMatchObject({
    status: 400,
  });
  expect(location(await addReference(args("/references", { intent: "sample", sourceVideoId })))).not.toBe(path);
  expect((await reference({ ...args(path), params: { sourceVideoId } })).analysis).toBeNull();
  expect(
    (await references(args("/references"))).items.find((item) => item.source.id === sourceVideoId)?.analysis,
  ).toBeNull();
});

it.each(["javascript:alert(1)", "data:text/html,x"])(
  "returns URL field errors for unsafe reference and product forms: %s",
  async (url) => {
    const referenceResult = await addReference(
      args("/references", { intent: "create", title: "Reference", sourceUrl: url }),
    );
    expect(referenceResult).toMatchObject({
      init: { status: 400 },
      data: { errors: { sourceUrl: "Enter a valid URL." }, values: { sourceUrl: url } },
    });
    const productResult = await createProduct(
      args("/products/new", { ...productFormValues(sampleProductV2), productUrl: url }),
    );
    expect(productResult).toMatchObject({
      init: { status: 400 },
      data: { errors: { productUrl: "Enter a valid URL." }, values: { productUrl: url } },
    });
    if (referenceResult instanceof Response || productResult instanceof Response)
      throw new Error("Expected field errors");
    const ReferenceForm = createRoutesStub([{ id: "references", path: "/references", Component: References }]);
    const referenceHtml = renderToStaticMarkup(
      createElement(ReferenceForm, {
        initialEntries: ["/references"],
        hydrationData: { loaderData: { references: { items: [] } }, actionData: { references: referenceResult.data } },
      }),
    );
    expect(referenceHtml).toContain('id="sourceUrl-error" class="field-error">Enter a valid URL.');
    expect(referenceHtml).toContain(`value="${url}"`);
    const ProductForm = createRoutesStub([{ id: "product-new", path: "/products/new", Component: ProductNew }]);
    const productHtml = renderToStaticMarkup(
      createElement(ProductForm, {
        initialEntries: ["/products/new"],
        hydrationData: { actionData: { "product-new": productResult.data } },
      }),
    );
    expect(productHtml).toContain('id="productUrl-error">Enter a valid URL.');
    expect(productHtml).toContain(`${url}</textarea>`);
  },
);

it.each(["https://example.com/bad\u0000url", "bad\u0000url"])(
  "returns actionable reference field errors even alongside a URL issue: %s",
  async (sourceUrl) => {
    const values = { intent: "create", title: "Bad\u0000title", sourceUrl };
    expect(await addReference(args("/references", values))).toMatchObject({
      init: { status: 400 },
      data: {
        values: { title: values.title, sourceUrl },
        errors: { title: "Remove unsupported characters", sourceUrl: "Remove unsupported characters" },
      },
    });
  },
);

it("keeps the existing reference messages for missing titles and ordinary invalid URLs", async () => {
  expect(await addReference(args("/references", { intent: "create", title: "", sourceUrl: "bad" }))).toMatchObject({
    init: { status: 400 },
    data: { errors: { title: "Enter a title.", sourceUrl: "Enter a valid URL." } },
  });
});

it.each(["title", "sourceUrl"])("rejects a file as a reference %s without creating a reference", async (field) => {
  const before = await references(args("/references"));
  const form = new FormData();
  form.set("intent", "create");
  form.set("title", "Reference title");
  form.set("sourceUrl", "https://example.com/video");
  form.set(field, new File(["Reference field"], `${field}.txt`, { type: "text/plain" }));
  const actionArgs = args("/references");
  await expect(
    addReference({ ...actionArgs, request: new Request(actionArgs.url, { method: "POST", body: form }) }),
  ).rejects.toMatchObject({ status: 400 });
  expect((await references(args("/references"))).items).toEqual(before.items);
});

it("saves manual products, preserves image refs, rejects stale edits and keeps the brief's old snapshot", async () => {
  const products = await Effect.runPromise(Products.pipe(Effect.provide(domainLayer)));
  const initial = await Effect.runPromise(
    products.create(access, {
      schemaVersion: 2,
      origin: "user",
      content: { ...sampleProductV2, name: "My pouch", imageRefs: ["private/pouch.jpg"] },
    }),
  );
  const path = `/products/${initial.productId}`;
  const post = (name: string) =>
    editProduct({
      ...args(path, { ...productFormValues({ ...initial.content, name }), expectedCurrentVersionId: initial.id }),
      params: { productId: initial.productId },
    });
  const referencePath = location(await addReference(args("/references", { intent: "sample" })));
  const sourceVideoId = referencePath.split("/").at(-1) ?? "";
  const analysis = (await reference({ ...args(referencePath), params: { sourceVideoId } })).analysis;
  if (!analysis) throw new Error("Expected saved analysis");
  const briefService = await Effect.runPromise(Briefs.pipe(Effect.provide(domainLayer)));
  const snapshot = await Effect.runPromise(
    briefService.create(access, {
      schemaVersion: 3,
      origin: "fixture",
      modelId: null,
      promptVersion: null,
      settings: null,
      analysisVersionId: analysis.id,
      productVersionId: initial.id,
      options: { closeness: "close" },
      content: buildSampleBrief(analysis.content, initial.content),
    }),
  );
  const briefPath = `/briefs/${snapshot.briefId}`;
  expect(location(await post("New pouch"))).toBe(path);
  const current = await product({ ...args(path), params: { productId: initial.productId } });
  expect(current.version).toMatchObject({
    version: 2,
    origin: "user",
    content: { name: "New pouch", imageRefs: ["private/pouch.jpg"] },
  });
  expect(await post("Stale pouch")).toMatchObject({
    init: { status: 409 },
    data: { error: "Someone else saved first. Reload before saving again.", values: { name: "Stale pouch" } },
  });
  const saved = await brief({ ...args(briefPath), params: { briefId: briefPath.split("/").at(-1) ?? "" } });
  expect(saved.product.id).toBe(initial.id);
  expect(saved.version.content.overview.product).toBe("My pouch");
  const manualPath = location(
    await createProduct(args("/products/new", productFormValues({ ...sampleProductV2, name: "User product" }))),
  );
  expect(
    (await product({ ...args(manualPath), params: { productId: manualPath.split("/").at(-1) ?? "" } })).version.origin,
  ).toBe("user");
  expect(await createProduct(args("/products/new", { name: "", productUrl: "bad" }))).toMatchObject({
    init: { status: 400 },
    data: { errors: { name: expect.any(String), productUrl: expect.any(String) }, values: { productUrl: "bad" } },
  });
});

it.each(["fixture", "user"] as const)(
  "preserves a product's %s origin when edited through the route",
  async (origin) => {
    const products = await Effect.runPromise(Products.pipe(Effect.provide(domainLayer)));
    const initial = await Effect.runPromise(
      products.create(access, { schemaVersion: 2, origin, content: sampleProductV2 }),
    );
    const path = `/products/${initial.productId}`;
    expect(
      location(
        await editProduct({
          ...args(path, {
            ...productFormValues({ ...initial.content, name: "Edited organizer" }),
            expectedCurrentVersionId: initial.id,
          }),
          params: { productId: initial.productId },
        }),
      ),
    ).toBe(path);
    expect((await product({ ...args(path), params: { productId: initial.productId } })).version).toMatchObject({
      origin,
      version: 2,
      content: { name: "Edited organizer" },
    });
  },
);

it("returns 404 for other workspaces' source, product, analysis selections and briefs", async () => {
  const foreign = new RouterContextProvider();
  foreign.set(accessContext, { ...access, workspaceId: "30000000-0000-4000-8000-000000000002" });
  const sourcePath = location(await addReference(args("/references", { intent: "sample" })));
  const sourceVideoId = sourcePath.split("/").at(-1) ?? "";
  const analysis = (await reference({ ...args(sourcePath), params: { sourceVideoId } })).analysis;
  const productPath = location(await addProduct(args("/products", { intent: "sample" })));
  const productId = productPath.split("/").at(-1) ?? "";
  const briefPath = location(
    await createBrief(args("/briefs/new", { analysisVersionId: analysis?.id ?? "", productId })),
  );
  const briefId = briefPath.split("/").at(-1) ?? "";
  await expect(reference({ ...args(sourcePath), context: foreign, params: { sourceVideoId } })).rejects.toMatchObject({
    status: 404,
  });
  await expect(product({ ...args(productPath), context: foreign, params: { productId } })).rejects.toMatchObject({
    status: 404,
  });
  await expect(brief({ ...args(briefPath), context: foreign, params: { briefId } })).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    briefChoices({ ...args(`/briefs/new?analysisVersionId=${analysis?.id}`), context: foreign }),
  ).rejects.toMatchObject({ status: 404 });
  await expect(briefChoices({ ...args(`/briefs/new?productId=${productId}`), context: foreign })).rejects.toMatchObject(
    { status: 404 },
  );
  for (const [path, load, id] of [
    ["/products", productList, productId],
    ["/references", references, sourceVideoId],
    ["/briefs", briefs, briefId],
  ] as const)
    await expect(load({ ...args(`${path}?before=${id}`), context: foreign })).rejects.toMatchObject({ status: 404 });
  await expect(
    createBrief({ ...args("/briefs/new", { analysisVersionId: analysis?.id ?? "", productId }), context: foreign }),
  ).rejects.toMatchObject({ status: 404 });
  expect((await briefs({ ...args("/briefs"), context: foreign })).items).toEqual([]);
  await expect(product({ ...args("/products/not-an-id"), params: { productId: "not-an-id" } })).rejects.toMatchObject({
    status: 404,
  });
});

it("returns only rendered product list fields", async () => {
  const path = location(await addProduct(args("/products", { intent: "sample" })));
  const id = path.split("/").at(-1);
  const listed = await productList(args("/products"));
  expect(listed.items.find((item) => item.head.id === id)).toEqual({
    head: { id },
    version: {
      name: sampleProductV2.name,
      brand: sampleProductV2.brand,
      category: sampleProductV2.category,
      version: 1,
      origin: "fixture",
    },
  });
});

it("returns select labels and IDs without version content for new briefs", async () => {
  const sourcePath = location(await addReference(args("/references", { intent: "sample" })));
  const sourceVideoId = sourcePath.split("/").at(-1) ?? "";
  const analysis = (await reference({ ...args(sourcePath), params: { sourceVideoId } })).analysis;
  const productPath = location(await addProduct(args("/products", { intent: "sample" })));
  const id = productPath.split("/").at(-1) ?? "";
  const choices = await briefChoices(args(`/briefs/new?analysisVersionId=${analysis?.id}&productId=${id}`));
  expect(choices.products.find((item) => item.id === id)).toEqual({
    id,
    name: sampleProductV2.name,
    version: 1,
    origin: "fixture",
  });
  expect(choices.analyses.find((item) => item.version.id === analysis?.id)).toEqual({
    title: "Sample: under-eye patches reference",
    version: { id: analysis?.id, version: 1, origin: "fixture" },
  });
  expect(JSON.stringify(choices)).not.toContain('"content":');
});

it("adds both selected items when they are outside the new-brief option lists", async () => {
  const [products, referencesService] = await Effect.runPromise(
    Effect.all([Products, ReferenceService]).pipe(Effect.provide(domainLayer)),
  );
  const scoped = { ...access, workspaceId: crypto.randomUUID() };
  const loadArgs = args("/briefs/new");
  loadArgs.context.set(accessContext, scoped);
  const source = await Effect.runPromise(referencesService.createSource(scoped, { title: "Source with revisions" }));
  const analysisInput = {
    schemaVersion: 2,
    origin: "fixture",
    modelId: null,
    promptVersion: null,
    settings: null,
    content: sampleAnalysis,
  } as const;
  const analysis = await Effect.runPromise(
    referencesService.appendAnalysisVersion(scoped, source.id, null, analysisInput),
  );
  const currentAnalysis = await Effect.runPromise(
    referencesService.appendAnalysisVersion(scoped, source.id, analysis.id, analysisInput),
  );
  const saved = [];
  vi.useFakeTimers();
  try {
    for (let i = 0; i < 101; i += 1) {
      vi.setSystemTime(new Date(`2026-01-01T00:00:00Z`).getTime() + i * 1000);
      saved.push(
        await Effect.runPromise(
          products.create(scoped, {
            schemaVersion: 2,
            origin: "fixture",
            content: { ...sampleProductV2, name: `Product ${i}` },
          }),
        ),
      );
    }
  } finally {
    vi.useRealTimers();
  }
  const selected = saved[0];
  if (!selected) throw new Error("Expected product");
  const initial = await briefChoices(loadArgs);
  expect(initial.products).toHaveLength(100);
  expect(initial.products.some((item) => item.id === selected.productId)).toBe(false);
  expect(initial.analyses).toEqual([
    { title: "Source with revisions", version: { id: currentAnalysis.id, version: 2, origin: "fixture" } },
  ]);
  const result = await briefChoices({
    ...loadArgs,
    request: new Request(
      `http://localhost/briefs/new?analysisVersionId=${analysis.id}&productId=${selected.productId}`,
    ),
  });
  expect(result.products).toHaveLength(101);
  expect(result.products.at(-1)).toEqual({ id: selected.productId, name: "Product 0", version: 1, origin: "fixture" });
  expect(result.analyses).toHaveLength(2);
  expect(result.analyses.at(-1)).toEqual({
    title: "Saved analysis",
    version: { id: analysis.id, version: 1, origin: "fixture" },
  });
  const Stub = createRoutesStub([{ id: "new", path: "/briefs/new", Component: BriefNew }]);
  const html = renderToStaticMarkup(
    createElement(Stub, {
      initialEntries: ["/briefs/new"],
      hydrationData: { loaderData: { new: result } },
    }),
  );
  expect(html).toContain(`value="${selected.productId}" selected="">Product 0 · v1 · Sample data</option>`);
  expect(html).toContain(`value="${analysis.id}" selected="">Saved analysis · v1 · Sample data</option>`);
});

it("does not fetch selected items again when they are already options", async () => {
  const [products, referencesService] = await Effect.runPromise(
    Effect.all([Products, ReferenceService]).pipe(Effect.provide(domainLayer)),
  );
  const sourcePath = location(await addReference(args("/references", { intent: "sample" })));
  const sourceVideoId = sourcePath.split("/").at(-1) ?? "";
  const analysis = (await reference({ ...args(sourcePath), params: { sourceVideoId } })).analysis;
  if (!analysis) throw new Error("Expected analysis");
  const saved = await Effect.runPromise(
    products.create(access, { schemaVersion: 2, origin: "fixture", content: sampleProductV2 }),
  );
  const productRead = vi.spyOn(products, "getCurrent");
  const analysisRead = vi.spyOn(referencesService, "getAnalysisVersion");
  try {
    const result = await briefChoices(
      args(`/briefs/new?analysisVersionId=${analysis.id}&productId=${saved.productId}`),
    );
    expect(result.products.some((item) => item.id === saved.productId)).toBe(true);
    expect(result.analyses.some((item) => item.version.id === analysis.id)).toBe(true);
    expect(productRead).not.toHaveBeenCalled();
    expect(analysisRead).not.toHaveBeenCalled();
  } finally {
    productRead.mockRestore();
    analysisRead.mockRestore();
  }
});

it.each(["/products", "/references", "/briefs"])(
  "returns 404 for malformed and unknown cursors on %s",
  async (path) => {
    const load = path === "/products" ? productList : path === "/references" ? references : briefs;
    for (const id of ["", "bad", crypto.randomUUID()])
      await expect(load(args(`${path}?before=${id}`))).rejects.toMatchObject({ status: 404 });
  },
);

it.each(["products", "references", "briefs"] as const)("renders page boundaries and links for %s", async (area) => {
  const scoped = { ...access, workspaceId: crypto.randomUUID() };
  const context = new RouterContextProvider();
  context.set(accessContext, scoped);
  const [products, referencesService, briefsService] = await Effect.runPromise(
    Effect.all([Products, ReferenceService, Briefs]).pipe(Effect.provide(domainLayer)),
  );
  const source = await Effect.runPromise(referencesService.createSource(scoped, { title: "Source" }));
  const analysis = await Effect.runPromise(
    referencesService.appendAnalysisVersion(scoped, source.id, null, {
      schemaVersion: 2,
      origin: "fixture",
      modelId: null,
      promptVersion: null,
      settings: null,
      content: sampleAnalysis,
    }),
  );
  const product = await Effect.runPromise(
    products.create(scoped, { schemaVersion: 2, origin: "fixture", content: sampleProductV2 }),
  );
  for (let i = 0; i < (area === "briefs" ? 51 : 50); i += 1) {
    if (area === "products")
      await Effect.runPromise(
        products.create(scoped, {
          schemaVersion: 2,
          origin: "fixture",
          content: sampleProductV2,
        }),
      );
    if (area === "references")
      await Effect.runPromise(referencesService.createSource(scoped, { title: `Reference ${i}` }));
    if (area === "briefs")
      await Effect.runPromise(
        briefsService.create(scoped, {
          schemaVersion: 3,
          origin: "fixture",
          modelId: null,
          promptVersion: null,
          settings: null,
          analysisVersionId: analysis.id,
          productVersionId: product.id,
          options: { closeness: "close" },
          content: buildSampleBrief(analysis.content, product.content),
        }),
      );
  }
  const load = area === "products" ? productList : area === "references" ? references : briefs;
  const component = area === "products" ? ProductsPage : area === "references" ? References : BriefsPage;
  const loadPage = (query = "") => load({ ...args(`/${area}${query}`), context });
  const newest = await loadPage();
  expect(newest.items).toHaveLength(50);
  expect(JSON.stringify(newest.items)).not.toContain('"content":');
  expect(newest.older).toBeTruthy();
  const Stub = createRoutesStub([{ id: area, path: `/${area}`, Component: component }]);
  const render = (data: unknown) =>
    renderToStaticMarkup(
      createElement(Stub, {
        initialEntries: [`/${area}`],
        hydrationData: { loaderData: { [area]: data } },
      }),
    );
  expect(render(newest)).toContain(`href="/${area}?before=${newest.older}"`);
  expect(render(newest)).not.toContain("Back to newest");
  const older = await loadPage(`?before=${newest.older}`);
  expect(older.items).toHaveLength(1);
  expect(older.older).toBeUndefined();
  expect(render(older)).toMatch(new RegExp(`href="/${area}"[^>]*>Back to newest</a>`));
  expect(render(older)).not.toContain("Show older");
});

it.each([
  ["javascript:alert(1)", null],
  ["data:text/html,x", null],
  ["https://example.com/reference", "https://example.com/reference"],
  ["http://example.com/reference", "http://example.com/reference"],
])("decides source-link safety in the loader before rendering a legacy URL: %s", async (sourceUrl, sourceLink) => {
  const path = location(await addReference(args("/references", { intent: "create", title: "Legacy reference" })));
  const sourceVideoId = path.split("/").at(-1) ?? "";
  const referencesService = await Effect.runPromise(ReferenceService.pipe(Effect.provide(domainLayer)));
  const read = vi.spyOn(referencesService, "getWithCurrentAnalysis").mockReturnValue(
    Effect.succeed({
      source: {
        ...(await Effect.runPromise(referencesService.getSource(access, sourceVideoIdSchema.parse(sourceVideoId)))),
        sourceUrl,
      },
      analysis: null,
    }),
  );
  try {
    const result = await reference({ ...args(path), params: { sourceVideoId } });
    expect(result.sourceLink).toBe(sourceLink);
    const Stub = createRoutesStub([{ id: "reference", path: "/references/:sourceVideoId", Component: ReferencePage }]);
    const html = renderToStaticMarkup(
      createElement(Stub, {
        initialEntries: [path],
        hydrationData: {
          loaderData: { reference: result },
        },
      }),
    );
    const renderedSource = html.match(/<p>Source reference \(not imported\): (.*?)<\/p>/u)?.[1];
    expect(renderedSource).toContain(sourceUrl);
    expect(renderedSource?.includes("<a ")).toBe(sourceLink !== null);
  } finally {
    read.mockRestore();
  }
});

it.each(["analysisVersionId", "productId"])("returns 404 for malformed and unknown %s selections", async (name) => {
  for (const id of ["bad", crypto.randomUUID()])
    await expect(briefChoices(args(`/briefs/new?${name}=${id}`))).rejects.toMatchObject({ status: 404 });
});
