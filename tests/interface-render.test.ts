import { Effect, ManagedRuntime } from "effect";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { expect, it } from "vitest";
import { AnalysisView } from "../app/components/analysis-view";
import { BriefView } from "../app/components/brief-view";
import { ProductEditor } from "../app/components/product-editor";
import { buildSampleBrief, sampleBriefFor, sampleAnalysis, sampleProductV2 } from "../app/domain/fixtures";
import { briefV1Fixture } from "./domain-fixtures";
import { parseVersionContent } from "../app/domain/contracts";
import { parseProductForm } from "../app/domain/product-form";
import { productFormValues } from "../app/domain/product-form-values";
import { Products } from "../app/domain/products";
import { References } from "../app/domain/references";
import { Briefs } from "../app/domain/briefs";
import { domainTestLayer } from "./domain-test-layer";

function markup(element: ReactElement) {
  const Routes = createRoutesStub([{ path: "/", Component: () => element }]);
  return renderToStaticMarkup(createElement(Routes, { initialEntries: ["/"] }));
}
function beatRows(html: string) {
  return Array.from(html.matchAll(/<tr><th scope="row">([\s\S]*?)<\/tr>/gu), (match) => match[1] ?? "");
}
const notice = "Sample data — hand-written for development, not AI output";

it("renders stored provenance and separate scene fields across analysis, product and brief views", async () => {
  const runtime = ManagedRuntime.make(domainTestLayer);
  try {
    const products = await runtime.runPromise(Products);
    const references = await runtime.runPromise(References);
    const briefs = await runtime.runPromise(Briefs);
    const access = {
      workspaceId: "40000000-0000-4000-8000-000000000001",
      clerkUserId: "user_render",
      role: "member",
    } as const;
    const source = await Effect.runPromise(references.createSource(access, { title: "Sample source" }));
    const metadata = {
      schemaVersion: 3,
      origin: "fixture",
      modelId: null,
      promptVersion: null,
      settings: null,
    } as const;
    const analysis = await Effect.runPromise(
      references.appendAnalysisVersion(access, source.id, null, {
        ...metadata,
        schemaVersion: 2,
        content: sampleAnalysis,
      }),
    );
    const product = await Effect.runPromise(
      products.create(access, { schemaVersion: 2, origin: "fixture", content: sampleProductV2 }),
    );
    const version = await Effect.runPromise(
      briefs.create(access, {
        ...metadata,
        analysisVersionId: analysis.id,
        productVersionId: product.id,
        options: { closeness: "close" },
        content: sampleBriefFor(analysis.content, product.content),
      }),
    );
    const analysisHtml = markup(createElement(AnalysisView, { version: analysis }));
    expect(analysisHtml).toContain(notice);
    for (const text of [
      "Creative breakdown",
      "Audience callout",
      "Curiosity gap",
      "Problem and solution",
      "Talking head",
      "Hook → Problem → Product intro → Demo → Result → Call to action",
      "Why it likely works",
      "Interpretation, not measured",
      "whole video",
      "Scene 5 · result",
    ])
      expect(analysisHtml).toContain(text);
    expect(analysisHtml.indexOf("Creative breakdown")).toBeLessThan(analysisHtml.indexOf("Transcript"));
    expect(analysisHtml).toContain('href="#source-scene-result"');
    expect(analysisHtml).toContain('id="source-scene-result"');
    const legacyAnalysis = {
      ...analysis,
      schemaVersion: 1,
      content: parseVersionContent("analysis", 1, sampleAnalysis),
    };
    expect(markup(createElement(AnalysisView, { version: legacyAnalysis }))).toContain(
      "Recorded before the creative breakdown existed.",
    );
    for (const label of [
      "Spoken dialogue",
      "Visual description",
      "Framing",
      "Action",
      "Editing notes",
      "Interpretation (not an observation)",
      "Uncertain — review needed",
      "Review notes",
    ])
      expect(analysisHtml).toContain(label);
    expect(analysisHtml).not.toContain("On-screen text");
    expect(analysisHtml).not.toContain("Puffy eyes? Watch this");
    expect(
      markup(createElement(ProductEditor, { version: product, values: productFormValues(product.content) })),
    ).toContain(notice);
    const userProduct = {
      ...product,
      origin: "user" as const,
      content: { ...product.content, name: "My travel pouch" },
    };
    expect(
      markup(createElement(ProductEditor, { version: userProduct, values: productFormValues(userProduct.content) })),
    ).not.toContain(notice);
    const briefHtml = markup(createElement(BriefView, { version, analysis, product: userProduct }));
    expect(briefHtml).toContain(notice);
    expect(briefHtml).toContain("Analysis: <span>Sample data</span>. Product: <span>User-entered</span>");
    expect(briefHtml).toContain("Reference creative this brief follows");
    expect(briefHtml).toContain("Copy for Google Docs");
    expect(briefHtml.indexOf("</article>")).toBeLessThan(briefHtml.indexOf("Copy for Google Docs"));
    expect(briefHtml.indexOf("Copy for Google Docs")).toBeLessThan(
      briefHtml.indexOf("Reference creative this brief follows"),
    );
    expect(briefHtml.indexOf("Reference creative this brief follows")).toBeLessThan(
      briefHtml.indexOf(`<strong>${notice}</strong>`),
    );
    expect(briefHtml).not.toContain("Briefs are read-only in this preview");
    expect(briefHtml).toContain("Reference interpretation, not measured");
    expect(briefHtml).toContain("Audience callout");
    expect(briefHtml).toContain("Hook → Problem → Product intro → Demo → Result → Call to action");
    expect(briefHtml).toContain(
      "Naming a specific, visible problem first lets viewers who have it recognize themselves at once.",
    );
    expect(markup(createElement(BriefView, { version, analysis: legacyAnalysis, product }))).toContain(
      "Recorded before the creative breakdown existed.",
    );
    expect(briefHtml).toContain("Original reference");
    for (const heading of [
      "1. Campaign Overview",
      "2. Script Option",
      "3. CREATOR FILMING GUIDE",
      "Beat / Timeline",
      "Guided Talking Points (Deliver in Natural Voice)",
    ])
      expect(briefHtml).toContain(heading);
    const rows = beatRows(briefHtml);
    expect(rows).toHaveLength(6);
    for (const [index, row] of rows.entries()) {
      // Original observations stay in details; the adapted directions omit old fields.
      const adapted = row.replace(/<details>[\s\S]*?<\/details>/gu, "");
      for (const removed of ["On-screen text", "Editing notes", "Supporting product claims", "Props"])
        expect(adapted).not.toContain(removed);
      expect(adapted.includes("&quot;")).toBe(index !== 1);
    }
    expect(rows[2]).toContain("This goes on first, before makeup.");
    expect(briefHtml).not.toContain("Shot / prop checklist");
    expect(briefHtml).not.toContain("<h2>Offer</h2>");
    const legacyHtml = markup(
      createElement(BriefView, {
        version: { ...version, schemaVersion: 1, content: parseVersionContent("brief", 1, briefV1Fixture) },
        analysis,
        product,
      }),
    );
    expect(legacyHtml).toContain("Created before the new brief layout");
    expect(legacyHtml).not.toContain("2. Pre-filming setup");
    expect(legacyHtml).not.toContain("4. Mandatory creator non-negotiables");
    const genericRows = beatRows(
      markup(
        createElement(BriefView, {
          version: {
            ...version,
            content: parseVersionContent("brief", 3, buildSampleBrief(analysis.content, product.content)),
          },
          analysis,
          product,
        }),
      ),
    );
    expect(genericRows).toHaveLength(6);
    for (const row of genericRows) expect(row).not.toContain("Example line (optional, in your own words)");
    expect(briefHtml).toContain(product.id);
    expect(briefHtml).toContain(analysis.id);
    expect(
      markup(createElement(BriefView, { version, analysis: { ...analysis, origin: "user_edit" }, product })),
    ).toContain("Analysis: <span>User-edited</span>. Product: <span>Sample data</span>");
  } finally {
    await runtime.dispose();
  }
});

it("shows validation errors beside fields with submitted text retained", () => {
  const form = new FormData();
  form.set("name", "");
  form.set("brand", "My brand");
  form.set("productUrl", "not-a-url");
  const result = parseProductForm(form);
  if (result.success) throw new Error("Expected invalid form");
  const html = markup(createElement(ProductEditor, { values: result.values, errors: result.errors }));
  expect(html).toContain('aria-describedby="name-error"');
  expect(html).toContain('id="name-error">Enter a valid product name.');
  expect(html).toContain('id="productUrl-error">Enter a valid URL.');
  expect(html).toContain("not-a-url</textarea>");
  expect(html).toContain("My brand</textarea>");
});
