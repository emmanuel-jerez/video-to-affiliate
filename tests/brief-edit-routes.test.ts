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
import { domainLayer } from "../app/domain/layers.server";
import { Briefs } from "../app/domain/briefs";
import { Products } from "../app/domain/products";
import { References } from "../app/domain/references";
import { analysisFixture, briefV3Fixture as briefFixture, productFixture } from "./domain-fixtures";
import { briefV1Fixture } from "./domain-fixtures";
import { parseVersionContent, type BriefContentV3 } from "../app/domain/contracts";
import { parseBriefOutput } from "../app/domain/brief-output";
import { briefPromptVersion } from "../app/domain/brief-prompt";
import BriefPage from "../app/routes/brief";
import BriefEdit from "../app/routes/brief-edit";
import { loader, action } from "../app/http/brief-edit.server";
import { loader as view } from "../app/http/brief.server";

async function setup(
  content: BriefContentV3 = briefFixture,
  origin: "fixture" | "ai" = "fixture",
  analysisContent = analysisFixture,
  productContent = productFixture,
) {
  const access = { workspaceId: crypto.randomUUID(), clerkUserId: "user_editor", role: "member" } as const;
  const context = new RouterContextProvider();
  context.set(accessContext, access);
  const [briefs, products, references] = await Effect.runPromise(
    Effect.all([Briefs, Products, References]).pipe(Effect.provide(domainLayer)),
  );
  const source = await Effect.runPromise(references.createSource(access, { title: "Reference" }));
  const analysis = await Effect.runPromise(
    references.appendAnalysisVersion(access, source.id, null, {
      schemaVersion: 2,
      origin: "fixture",
      modelId: null,
      promptVersion: null,
      settings: null,
      content: analysisContent,
    }),
  );
  const product = await Effect.runPromise(
    products.create(access, { schemaVersion: 2, origin: "fixture", content: productContent }),
  );
  const version = await Effect.runPromise(
    briefs.create(access, {
      schemaVersion: 3,
      origin,
      modelId: origin === "ai" ? "gemini-test" : null,
      promptVersion: origin === "ai" ? briefPromptVersion : null,
      settings: origin === "ai" ? { maxOutputTokens: 24576 } : null,
      content,
      analysisVersionId: analysis.id,
      productVersionId: product.id,
      options: { closeness: "close", tone: "Keep the saved option" },
    }),
  );
  const path = `/briefs/${version.briefId}/edit`;
  const args = (form?: FormData, query = "") => ({
    context,
    params: { briefId: version.briefId },
    url: new URL(`http://localhost${path}${query}`),
    pattern: path,
    request: new Request(`http://localhost${path}${query}`, form ? { method: "POST", body: form } : {}),
  });
  const loaded = await loader(args());
  const render = (actionData?: unknown, loadedData = loaded) => {
    const Stub = createRoutesStub([{ id: "edit", path: "/briefs/:briefId/edit", Component: BriefEdit }]);
    return renderToStaticMarkup(
      createElement(Stub, {
        initialEntries: [path],
        hydrationData: { loaderData: { edit: loadedData }, actionData: actionData ? { edit: actionData } : null },
      }),
    );
  };
  return { access, context, briefs, version, analysis, product, args, loaded, render };
}

// Submit the server-rendered controls, including only checked checkboxes and the clicked button.
function formFrom(html: string, intent = "save") {
  const form = new FormData();
  const decode = (value: string) =>
    value
      .replace(/&quot;/gu, '"')
      .replace(/&#x27;/gu, "'")
      .replace(/&lt;/gu, "<")
      .replace(/&gt;/gu, ">")
      .replace(/&amp;/gu, "&");
  for (const match of html.matchAll(/<(input|textarea)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/textarea>|>)/gu)) {
    const [, tag, rawAttributes = "", rawContent = ""] = match;
    // HTML parsing normalizes newlines; text inputs strip them, and textarea drops its first LF.
    const attributes = rawAttributes.replace(/\r\n?/gu, "\n");
    const content = rawContent.replace(/\r\n?/gu, "\n").replace(/^\n/u, "");
    const name = attributes.match(/\bname="([^"]*)"/u)?.[1];
    if (!name || (/type="checkbox"/u.test(attributes) && !/\bchecked=""/u.test(attributes))) continue;
    const rawValue = tag === "textarea" ? content : (attributes.match(/\bvalue="([^"]*)"/u)?.[1] ?? "");
    const value = /type="text"/u.test(attributes) ? rawValue.replace(/[\r\n]/gu, "") : rawValue;
    form.append(decode(name), decode(value).replace(/\r\n|\r|\n/gu, "\r\n"));
  }
  for (const match of html.matchAll(/<select\b[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/select>/gu)) {
    const option =
      match[2]?.match(/<option[^>]*value="([^"]*)"[^>]*selected=""/u) ??
      match[2]?.match(/<option[^>]*value="([^"]*)"/u);
    form.append(decode(match[1] ?? ""), decode(option?.[1] ?? ""));
  }
  form.set("intent", intent);
  return form;
}

it.each([
  ...[
    "plain",
    "a | b | c",
    "first\nsecond",
    "\nfirst\n\nsecond\n",
    "  spaced  ",
    "a\r\nb\rc\n",
    '<tag> & "quotes" 🎬',
  ].map((edge) => ({ edge, durationMs: 5000 })),
  { edge: "largest valid timestamp", durationMs: Number.MAX_SAFE_INTEGER },
])(
  "preserves every brief field on an unedited rendered-form save: $edge, $durationMs ms",
  async ({ edge, durationMs }) => {
    const text = (label: string) => `${edge}${label}${edge}`;
    const sceneIds = [text("scene-one"), text("scene-two")];
    const claimIds = [text("claim-one"), text("claim-two")];
    const analysis = {
      ...analysisFixture,
      durationMs,
      scenes: sceneIds.map((id, index) => ({
        ...analysisFixture.scenes[0]!,
        id,
        startMs: index === 0 ? 0 : Math.floor(durationMs / 2),
        endMs: index === 0 ? Math.floor(durationMs / 2) : durationMs,
        onScreenText: [],
      })),
      creative: {
        ...analysisFixture.creative,
        whyItWorks: [{ reason: "Show the routine", sceneIds }],
      },
    };
    const product = {
      ...productFixture,
      claims: claimIds.map((id) => ({ id, text: "Light texture", source: "Product label" })),
    };
    const content: BriefContentV3 = {
      conceptName: text("concept"),
      overview: {
        product: text("product"),
        concept: text("visual concept"),
        angle: { name: text("angle name"), reason: text("angle reason") },
      },
      hookOptions: [
        { angle: text("hook angle"), line: text("hook line") },
        { angle: text("another hook angle"), line: text("another hook line") },
      ],
      videoType: text("video type"),
      scriptSummary: text("script summary"),
      adCode: text("ad code"),
      creatorType: text("creator type"),
      offer: text("offer"),
      preFilming: [text("setup"), text("setup"), text("another setup")],
      beats: [0, 1].map((index) => ({
        id: text(`beat ${index}`),
        label: text("beat label"),
        startMs: (index === 0 ? 0 : Math.floor(durationMs / 2)) + 1,
        endMs: index === 0 ? Math.floor(durationMs / 2) : durationMs,
        sourceSceneIds: [sceneIds[1]!, sceneIds[0]!, sceneIds[1]!],
        supportingClaimIds: [claimIds[1]!, claimIds[0]!, claimIds[1]!],
        rules: [text("rule"), text("rule"), text("another rule")],
        visualActions: [text("visual action"), text("visual action"), text("another visual action")],
        talkingPoints: [
          {
            segments: [
              { kind: "direction", text: text("direction") },
              { kind: "line", text: text("line") },
              { kind: "onScreenText", text: text("overlay") },
              { kind: "line", text: text("another line") },
            ],
          },
          { segments: [{ kind: "direction", text: text("another direction") }] },
        ],
      })),
      reviewNotes: [text("review note"), text("review note"), text("another review note")],
    };
    const s = await setup(content, "fixture", analysis, product);
    const result = await action(s.args(formFrom(s.render())));
    expect(result).toBeInstanceOf(Response);
    const saved = await Effect.runPromise(s.briefs.getCurrent(s.access, s.version.briefId));
    expect(saved.version.content).toEqual({ ...content, schemaVersion: 3 });
  },
);

it.each([false, true])("edits generated AI output as user_edit, clearing review notes: %s", async (clearNotes) => {
  const generated = parseBriefOutput(JSON.stringify(briefFixture), analysisFixture, productFixture);
  if (!generated.ok) throw new Error("Expected usable generated output");
  expect(generated.content.reviewNotes).toEqual(["No hook options were provided."]);
  const s = await setup(generated.content, "ai");
  expect(s.loaded.version.origin).toBe("ai");
  const html = s.render();
  expect(html).toContain("No hook options were provided.");
  const form = formFrom(html);
  expect(form.get("reviewNotes.0")).toBe("keep");
  form.set("conceptName", "Reviewed AI concept");
  if (clearNotes) form.delete("reviewNotes.0");
  const response = await action(s.args(form));
  if (!(response instanceof Response)) throw new Error("Expected redirect after saving");
  expect(response.status).toBe(302);
  const saved = await loader(s.args());
  expect(saved.version).toMatchObject({
    origin: "user_edit",
    version: 2,
    modelId: null,
    promptVersion: null,
    settings: null,
    analysisVersionId: s.analysis.id,
    productVersionId: s.product.id,
    content: {
      conceptName: "Reviewed AI concept",
      reviewNotes: clearNotes ? [] : ["No hook options were provided."],
    },
  });
  expect(s.render(undefined, saved).includes("No hook options were provided.")).toBe(!clearNotes);
  expect((await Effect.runPromise(s.briefs.getVersion(s.access, s.version.id))).content.reviewNotes).toEqual([
    "No hook options were provided.",
  ]);
});

it("saves the plain rendered form as a v3 user edit with decimal timings and pinned inputs", async () => {
  const s = await setup({
    ...briefFixture,
    hookOptions: [{ angle: "Old angle", line: "Old line" }],
    preFilming: ["Old setup"],
    reviewNotes: ["Review before filming"],
  });
  const form = formFrom(s.render());
  form.set("conceptName", "Kai's edited concept");
  for (const [name, value] of Object.entries({
    "overview.product": "Edited cream",
    "overview.concept": "Apply the cream on camera",
    "overview.angle.name": "Daily texture",
    "overview.angle.reason": "Make the texture visible",
    videoType: "Demonstration",
    scriptSummary: "Open with the result",
    adCode: "EG-051",
    creatorType: "Retainer",
    offer: "67% off",
    "hookOptions.0.angle": "Texture",
    "hookOptions.0.line": "See this texture",
    "preFilming.0": "Lighting: Face a window",
    "beats.0.label": "Texture hook",
    "beats.0.visualActions.0": "Hold the jar",
    "beats.0.visualActions.1": "Show the label",
    "beats.0.talkingPoints.0.segments.0.kind": "direction",
    "beats.0.talkingPoints.0.segments.0.text": "Explain the texture in your routine",
    "beats.0.talkingPoints.0.segments.1.kind": "line",
    "beats.0.talkingPoints.0.segments.1.text": "Feel the light texture.",
    "beats.0.rules.0": "Show the label so viewers can identify the product",
  }))
    form.set(name, value);
  form.set("beats.0.startMs", "0.125");
  form.set("beats.0.endMs", "3.875");
  const result = await action(s.args(form));
  expect(result).toBeInstanceOf(Response);
  if (!(result instanceof Response)) throw new Error("Expected redirect");
  expect(result.status).toBe(302);
  expect(result.headers.get("Location")).toBe(`/briefs/${s.version.briefId}`);
  const saved = await Effect.runPromise(s.briefs.getCurrent(s.access, s.version.briefId));
  expect(saved.version).toMatchObject({
    version: 2,
    origin: "user_edit",
    schemaVersion: 3,
    analysisVersionId: s.analysis.id,
    productVersionId: s.product.id,
    options: s.version.options,
    content: {
      conceptName: "Kai's edited concept",
      overview: {
        product: "Edited cream",
        concept: "Apply the cream on camera",
        angle: { name: "Daily texture", reason: "Make the texture visible" },
      },
      hookOptions: [{ angle: "Texture", line: "See this texture" }],
      videoType: "Demonstration",
      scriptSummary: "Open with the result",
      adCode: "EG-051",
      creatorType: "Retainer",
      offer: "67% off",
      preFilming: ["Lighting: Face a window"],
      beats: [
        {
          id: "adapted-opening",
          label: "Texture hook",
          startMs: 125,
          endMs: 3875,
          sourceSceneIds: ["opening"],
          supportingClaimIds: ["texture"],
          visualActions: ["Hold the jar", "Show the label"],
          talkingPoints: [
            {
              segments: [
                { kind: "direction", text: "Explain the texture in your routine" },
                { kind: "line", text: "Feel the light texture." },
              ],
            },
          ],
          rules: ["Show the label so viewers can identify the product"],
        },
      ],
      reviewNotes: ["Review before filming"],
    },
  });
});

it("returns field errors with the submitted draft, including invalid references and unsupported text", async () => {
  const s = await setup();
  const invalid = formFrom(s.render());
  invalid.set("conceptName", "");
  invalid.set("overview.concept", "Keep my changed tone");
  invalid.set("beats.0.startMs", "not a time");
  invalid.set("beats.0.visualActions.0", "bad\u0000action");
  const result = await action(s.args(invalid));
  expect(result).toMatchObject({
    init: { status: 400 },
    data: {
      values: { overview: { concept: "Keep my changed tone" }, beats: [{ startMs: "not a time" }] },
      errors: {
        conceptName: expect.any(String),
        "beats.0.startMs": expect.any(String),
        "beats.0.visualActions.0": "Remove unsupported characters",
      },
    },
  });
  if (result instanceof Response) throw new Error("Expected draft response");
  const html = s.render(result.data);
  expect(html).toContain('aria-describedby="beats.0.startMs-error"');
  expect(html).toContain('id="beats.0.visualActions.0-error"');
  expect(formFrom(html).get("overview.concept")).toBe("Keep my changed tone");
  expect(html).toContain('value="not a time"');
  const references = formFrom(s.render());
  references.set("beats.0.sourceSceneIds.0", "fabricated scene");
  references.set("beats.0.supportingClaimIds.0", "fabricated claim");
  references.set("beats.0.endMs", "5.001");
  expect(await action(s.args(references))).toMatchObject({
    init: { status: 400 },
    data: {
      errors: {
        "beats.0.sourceSceneIds": expect.any(String),
        "beats.0.supportingClaimIds": expect.any(String),
        "beats.0.endMs": expect.any(String),
      },
    },
  });
  expect((await Effect.runPromise(s.briefs.getCurrent(s.access, s.version.briefId))).version.version).toBe(1);
});

it("keeps a conflicting draft and its original expected version through another submission", async () => {
  const s = await setup();
  const first = formFrom(s.render());
  first.set("conceptName", "Saved first");
  await action(s.args(first));
  const stale = formFrom(s.render());
  stale.set("conceptName", "My unsaved draft");
  const result = await action(s.args(stale));
  expect(result).toMatchObject({
    init: { status: 409 },
    data: {
      error: "Someone else saved first. Reload before saving again.",
      expectedCurrentVersionId: s.version.id,
      values: { conceptName: "My unsaved draft" },
    },
  });
  if (result instanceof Response) throw new Error("Expected conflict response");
  const draft = formFrom(s.render(result.data));
  expect(draft.get("expectedCurrentVersionId")).toBe(s.version.id);
  expect(await action(s.args(draft))).toMatchObject({ init: { status: 409 } });
  expect((await Effect.runPromise(s.briefs.getCurrent(s.access, s.version.briefId))).version.content.conceptName).toBe(
    "Saved first",
  );
});

it("keeps the original review notes attached to a stale draft after loader revalidation", async () => {
  const s = await setup({ ...briefFixture, reviewNotes: ["Check lighting", "Check claim"] });
  const first = formFrom(s.render());
  first.delete("reviewNotes.0");
  await action(s.args(first));
  const stale = formFrom(s.render());
  const result = await action(s.args(stale));
  if (result instanceof Response) throw new Error("Expected draft");
  const html = s.render(result.data, await loader(s.args()));
  expect(html).toContain("Check lighting");
  expect(html).toContain("Check claim");
  expect(formFrom(html).get("reviewNotes.1")).toBe("keep");
});

it("opens legacy nulls empty and requires v3 fields and timings before saving", async () => {
  const s = await setup();
  const legacy = { ...s.version, schemaVersion: 1, content: parseVersionContent("brief", 1, briefV1Fixture) };
  const current = await Effect.runPromise(s.briefs.getCurrent(s.access, s.version.briefId));
  const readCurrent = vi.spyOn(s.briefs, "getCurrent").mockReturnValue(Effect.succeed({ ...current, version: legacy }));
  const readVersion = vi.spyOn(s.briefs, "getVersion").mockReturnValue(Effect.succeed(legacy));
  let submitted: FormData;
  try {
    const loaded = await loader(s.args());
    const Stub = createRoutesStub([{ id: "edit", path: "/briefs/:briefId/edit", Component: BriefEdit }]);
    const html = renderToStaticMarkup(
      createElement(Stub, {
        initialEntries: [`/briefs/${s.version.briefId}/edit`],
        hydrationData: { loaderData: { edit: loaded } },
      }),
    );
    expect(formFrom(html).get("conceptName")).toBe("");
    expect(html).toContain('name="beats.0.startMs" value=""');
    submitted = formFrom(html);
    expect(await action(s.args(submitted))).toMatchObject({
      init: { status: 400 },
      data: {
        errors: {
          conceptName: expect.any(String),
          "overview.angle.name": expect.any(String),
          "overview.angle.reason": expect.any(String),
          "beats.0.startMs": expect.any(String),
          "beats.0.endMs": expect.any(String),
        },
      },
    });
    submitted.set("conceptName", "Migrated daily routine");
    submitted.set("videoType", "Routine Video");
    submitted.set("scriptSummary", "A daily routine");
    submitted.set("overview.angle.name", "Routine");
    submitted.set("overview.angle.reason", "Show the product in use");
    submitted.set("overview.format", "Talking head");
    submitted.set("overview.concept", "Candid");
    submitted.set("beats.0.startMs", "0");
    submitted.set("beats.0.endMs", "5");
    expect(await action(s.args(submitted))).toBeInstanceOf(Response);
  } finally {
    readCurrent.mockRestore();
    readVersion.mockRestore();
  }
  expect((await Effect.runPromise(s.briefs.getCurrent(s.access, s.version.briefId))).version).toMatchObject({
    schemaVersion: 3,
    origin: "user_edit",
    content: { conceptName: "Migrated daily routine", beats: [{ startMs: 0, endMs: 5000 }] },
  });
});

it.each(["fixture", "ai"] as const)(
  "views a past %s version with its provenance and review context",
  async (origin) => {
    const s = await setup({ ...briefFixture, reviewNotes: ["Check the generated claims"] }, origin);
    const form = formFrom(s.render());
    form.set("conceptName", "New current concept");
    await action(s.args(form));
    const loaded = await view(s.args(undefined, "?version=1"));
    expect(loaded.isHistorical).toBe(true);
    expect(loaded.version.content.conceptName).toBe("Daily routine");
    expect(loaded.history.items.map((row) => row.version)).toEqual([2, 1]);
    expect(JSON.stringify(loaded.history)).not.toContain('"content"');
    const Stub = createRoutesStub([{ id: "view", path: "/briefs/:briefId", Component: BriefPage }]);
    const render = (data: typeof loaded, query = "") =>
      renderToStaticMarkup(
        createElement(Stub, {
          initialEntries: [`/briefs/${s.version.briefId}${query}`],
          hydrationData: { loaderData: { view: data } },
        }),
      );
    const html = render(loaded, "?version=1");
    expect(html).toContain("This is not the current version.");
    expect(html).toContain("<h1>AFFILIATE CREATOR BRIEF &amp; SCRIPTS</h1>");
    expect(html).toContain("&#x27;Daily routine&#x27; Routine Video");
    expect(html).not.toContain("New current concept");
    expect(html).not.toContain("Edit brief");
    expect(html).not.toContain(`href="/briefs/${s.version.briefId}/edit"`);
    expect(html).toContain(`href="/briefs/${s.version.briefId}?version=2"`);
    expect(html).toMatch(/aria-current="page"[^>]*href="[^"]*\?version=1"/u);
    expect(html).toContain("User-edited");
    const order = [
      "</article>",
      "Copy for Google Docs",
      '<h2 id="versions-heading">Versions</h2>',
      "This is not the current version.",
      ...(origin === "ai"
        ? ["AI brief — check product facts, claims, shots and suggested lines before sharing with creators."]
        : []),
      "<h2>Review notes</h2>",
      "Check the generated claims",
      "Reference creative this brief follows",
      ...(origin === "fixture" ? ["Sample data — hand-written for development, not AI output"] : []),
      "<h2>Provenance</h2>",
    ].map((text) => html.indexOf(text));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html.includes("AI brief —")).toBe(origin === "ai");
    expect(html).toContain("Sample data — hand-written for development, not AI output");
    for (const query of ["", "?version=2"]) {
      const current = await view(s.args(undefined, query));
      expect(current.isHistorical).toBe(false);
      const currentHtml = render(current, query);
      expect(currentHtml).toContain("&#x27;New current concept&#x27; Routine Video");
      expect(currentHtml).toContain("Copy for Google Docs");
      expect(currentHtml).toContain(`href="/briefs/${s.version.briefId}/edit"`);
      expect(currentHtml).not.toContain("This is not the current version.");
      expect(currentHtml).not.toContain("AI brief —");
      expect(currentHtml).toContain("Check the generated claims");
      expect(currentHtml.indexOf("Copy for Google Docs")).toBeLessThan(currentHtml.indexOf("Edit brief"));
      expect(currentHtml.indexOf("Edit brief")).toBeLessThan(currentHtml.indexOf('id="versions-heading"'));
    }
    for (const query of [
      "?version=3",
      "?version=",
      "?version=-1",
      "?version=1.5",
      "?version=2147483648",
      "?before=bad",
      `?before=${crypto.randomUUID()}`,
    ])
      await expect(view(s.args(undefined, query))).rejects.toMatchObject({ status: 404 });
    const foreign = new RouterContextProvider();
    foreign.set(accessContext, { ...s.access, workspaceId: crypto.randomUUID() });
    await expect(view({ ...s.args(undefined, "?version=1"), context: foreign })).rejects.toMatchObject({ status: 404 });
    const another = await setup();
    const wrongBrief = formFrom(s.render());
    wrongBrief.set("expectedCurrentVersionId", another.version.id);
    await expect(action(s.args(wrongBrief))).rejects.toMatchObject({ status: 404 });
    await expect(loader({ ...s.args(), context: foreign })).rejects.toMatchObject({ status: 404 });
  },
);

it("adds, removes, and reorders every repeatable section through plain form posts without saving", async () => {
  const s = await setup();
  let html = s.render();
  const change = async (intent: string, fields: Record<string, string> = {}) => {
    const form = formFrom(html, intent);
    form.set("conceptName", "Draft stays intact");
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    const result = await action(s.args(form));
    if (result instanceof Response) throw new Error("Expected editor response");
    expect(result.init?.status).toBe(200);
    html = s.render(result.data);
    return result.data.values;
  };
  const cases = [
    {
      collection: "hookOptions",
      first: "hookOptions.0.angle",
      second: "hookOptions.1.angle",
      values: ["First | angle\nname", "Second | angle\nname"],
    },
    {
      collection: "preFilming",
      first: "preFilming.0",
      second: "preFilming.1",
      values: ["First | setup\ncontinued", "Second | setup\ncontinued"],
    },
  ];
  for (const row of cases) {
    await change(`add:${row.collection}`);
    await change(`add:${row.collection}`, { [row.first]: row.values[0] ?? "" });
    await change(`up:${row.collection}:1`, { [row.second]: row.values[1] ?? "" });
    expect(formFrom(html).get(row.first)).toBe(row.values[1]?.replaceAll("\n", "\r\n"));
    await change(`down:${row.collection}:0`);
    expect(formFrom(html).get(row.first)).toBe(row.values[0]?.replaceAll("\n", "\r\n"));
    await change(`remove:${row.collection}:0`);
    expect(formFrom(html).get(row.first)).toBe(row.values[1]?.replaceAll("\n", "\r\n"));
    await change(`remove:${row.collection}:0`);
  }
  await change("add:visualActions:0");
  await change("up:visualActions:0:1", { "beats.0.visualActions.1": "Added | visual action\nwith camera framing" });
  expect(formFrom(html).get("beats.0.visualActions.0")).toBe("Added | visual action\r\nwith camera framing");
  await change("down:visualActions:0:0");
  await change("remove:visualActions:0:1");
  expect(formFrom(html).get("beats.0.visualActions.0")).toBe(briefFixture.beats[0]?.visualActions[0]);
  await change("add:talkingPoints:0");
  await change("up:talkingPoints:0:1", {
    "beats.0.talkingPoints.1.segments.0.text": "Added context",
  });
  expect(formFrom(html).get("beats.0.talkingPoints.0.segments.0.text")).toBe("Added context");
  await change("down:talkingPoints:0:0");
  await change("remove:talkingPoints:0:1");
  await change("add:rules:0");
  await change("add:rules:0", { "beats.0.rules.0": "First | rule\ncontinued" });
  await change("up:rules:0:1", { "beats.0.rules.1": "Second rule" });
  expect(formFrom(html).get("beats.0.rules.0")).toBe("Second rule");
  await change("down:rules:0:0");
  await change("remove:rules:0:1");
  await change("remove:rules:0:0");
  await change("add:segments:0:0");
  await change("up:segments:0:0:2", {
    "beats.0.talkingPoints.0.segments.2.kind": "onScreenText",
    "beats.0.talkingPoints.0.segments.2.text": "$25? | guess\nnow",
  });
  expect(formFrom(html).get("beats.0.talkingPoints.0.segments.1.kind")).toBe("onScreenText");
  expect(formFrom(html).get("beats.0.talkingPoints.0.segments.1.text")).toBe("$25? | guess\r\nnow");
  await change("down:segments:0:0:1");
  await change("remove:segments:0:0:2");
  await change("add:beats");
  await change("up:beats:1", { "beats.1.label": "New beat", "beats.1.startMs": "3", "beats.1.endMs": "5" });
  expect(formFrom(html).get("beats.0.label")).toBe("New beat");
  await change("down:beats:0");
  await change("remove:beats:1");
  expect(formFrom(html).get("beats.0.id")).toBe("adapted-opening");
  expect(html).toContain('aria-label="Original reference for beat 1"');
  const referenceHtml = html.match(/<aside aria-label="Original reference for beat 1">([\s\S]*?)<\/aside>/u)?.[1];
  expect(referenceHtml).toContain("Try this routine.");
  expect(referenceHtml).not.toContain("On-screen text");
  expect(referenceHtml).not.toContain("Daily routine");
  expect((await Effect.runPromise(s.briefs.getCurrent(s.access, s.version.briefId))).version.version).toBe(1);
  const save = formFrom(html);
  save.delete("reviewNotes.0");
  expect(await action(s.args(save))).toBeInstanceOf(Response);
  expect((await Effect.runPromise(s.briefs.getCurrent(s.access, s.version.briefId))).version.content).toMatchObject({
    conceptName: "Draft stays intact",
    reviewNotes: [],
  });
});

it("pages version history with an extra row and keeps the viewed version in paging links", async () => {
  const s = await setup();
  let current = s.version;
  for (let i = 0; i < 50; i += 1)
    current = await Effect.runPromise(
      s.briefs.append(s.access, s.version.briefId, current.id, {
        schemaVersion: 3,
        origin: "user_edit",
        modelId: null,
        promptVersion: null,
        settings: null,
        content: briefFixture,
        analysisVersionId: s.analysis.id,
        productVersionId: s.product.id,
        options: s.version.options,
      }),
    );
  const first = await view(s.args(undefined, "?version=1"));
  expect(first.history.items).toHaveLength(50);
  expect(first.history.older).toBeTruthy();
  const Stub = createRoutesStub([{ id: "view", path: "/briefs/:briefId", Component: BriefPage }]);
  const render = (loaded: typeof first) =>
    renderToStaticMarkup(
      createElement(Stub, {
        initialEntries: [`/briefs/${s.version.briefId}?version=1`],
        hydrationData: { loaderData: { view: loaded } },
      }),
    );
  expect(render(first)).toContain(`?version=1&amp;before=${first.history.older}`);
  const next = await view(s.args(undefined, `?version=1&before=${first.history.older}`));
  expect(next.history.items.map((row) => row.version)).toEqual([1]);
  expect(next.history.older).toBeUndefined();
  expect(render(next)).toContain("Back to newest versions");
  expect(render(next)).not.toContain("Show older versions");
  expect(next.version.id).toBe(s.version.id);
});

it("opens a v2 draft with explicit field-loss notice and saves its setup, rules and talking points into v3", async () => {
  const { briefFixture: v2 } = await import("./domain-fixtures");
  const s = await setup();
  const legacyContent = {
    ...v2,
    preFilming: [{ title: "Light | first\nline", detail: "Window\nnext" }],
    nonNegotiables: [{ rule: "No filters", reason: "Fair comparison" }],
  };
  const legacy = { ...s.version, schemaVersion: 2, content: parseVersionContent("brief", 2, legacyContent) };
  const current = await Effect.runPromise(s.briefs.getCurrent(s.access, s.version.briefId));
  const readCurrent = vi.spyOn(s.briefs, "getCurrent").mockReturnValue(Effect.succeed({ ...current, version: legacy }));
  const readVersion = vi.spyOn(s.briefs, "getVersion").mockReturnValue(Effect.succeed(legacy));
  try {
    const html = s.render(undefined, await loader(s.args()));
    expect(html).toContain("format, audience, tone, core hook mechanic, key requirements, call to action");
    const form = formFrom(html);
    expect(form.get("preFilming.0")).toBe("Light | first\r\nline: Window\r\nnext");
    expect(form.get("preFilming.1")).toBe("No filters: Fair comparison");
    expect(form.get("beats.0.talkingPoints.0.segments.0.kind")).toBe("direction");
    expect(form.get("beats.0.talkingPoints.0.segments.0.text")).toBe(
      "Introduce the texture. Explain how it fits your routine.",
    );
    expect(form.get("beats.0.talkingPoints.0.segments.1.kind")).toBe("line");
    expect(form.get("beats.0.talkingPoints.0.segments.1.text")).toBe("A light texture for your routine.");
    for (const field of ["videoType", "scriptSummary", "adCode", "creatorType", "offer"])
      expect(form.get(field)).toBe("");
    form.set("videoType", "Routine Video");
    form.set("scriptSummary", "Show the texture");
    expect(await action(s.args(form))).toBeInstanceOf(Response);
  } finally {
    readCurrent.mockRestore();
    readVersion.mockRestore();
  }
  expect((await Effect.runPromise(s.briefs.getCurrent(s.access, s.version.briefId))).version).toMatchObject({
    schemaVersion: 3,
    content: {
      preFilming: ["Light | first\nline: Window\nnext", "No filters: Fair comparison"],
      beats: [
        {
          talkingPoints: [
            {
              segments: [
                { kind: "direction", text: "Introduce the texture. Explain how it fits your routine." },
                { kind: "line", text: "A light texture for your routine." },
              ],
            },
          ],
          rules: [],
        },
      ],
    },
  });
});

it("only keeps or clears the original review flags, ignoring forged note text", async () => {
  const notes = ["First | flag\r\nkeep exactly", "Duplicate flag", "Duplicate flag"];
  const s = await setup({ ...briefFixture, reviewNotes: notes });
  const html = s.render();
  const form = formFrom(html);
  for (const index of [0, 1, 2]) expect(form.get(`reviewNotes.${index}`)).toBe("keep");
  expect(html).not.toMatch(/<textarea[^>]*name="reviewNotes\./u);
  expect(html).not.toContain('value="add:reviewNotes"');
  await expect(action(s.args(formFrom(html, "add:reviewNotes")))).rejects.toMatchObject({ status: 400 });
  form.set("reviewNotes.1", "Rewritten flag");
  form.set("reviewNotes.99", "Invented flag");
  form.set("intent", "preview");
  const draft = await action(s.args(form));
  if (draft instanceof Response) throw new Error("Expected editor preview");
  const save = formFrom(s.render(draft.data));
  expect(save.has("reviewNotes.1")).toBe(false);
  expect(save.get("reviewNotes.2")).toBe("keep");
  expect(await action(s.args(save))).toBeInstanceOf(Response);
  expect(
    (await Effect.runPromise(s.briefs.getCurrent(s.access, s.version.briefId))).version.content.reviewNotes,
  ).toEqual([notes[0], notes[2]]);
});

it("requires text for a newly added segment and shows its field error before saving", async () => {
  const s = await setup();
  const draft = await action(s.args(formFrom(s.render(), "add:segments:0:0")));
  if (draft instanceof Response) throw new Error("Expected segment draft");
  const form = formFrom(s.render(draft.data));
  const path = "beats.0.talkingPoints.0.segments.2.text";
  const invalid = await action(s.args(form));
  expect(invalid).toMatchObject({
    init: { status: 400 },
    data: { errors: { [path]: "Enter text for this segment." } },
  });
  if (invalid instanceof Response) throw new Error("Expected field errors");
  const html = s.render(invalid.data);
  expect(html).toContain(`id="${path}-error"`);
  expect((await Effect.runPromise(s.briefs.getCurrent(s.access, s.version.briefId))).version.version).toBe(1);
  const fixed = formFrom(html);
  fixed.set(path, "Pause before answering.");
  expect(await action(s.args(fixed))).toBeInstanceOf(Response);
});
