import { expect, it } from "vitest";
import { serializeBrief } from "../app/components/brief-copy";
import { filmingGuide } from "../app/components/filming-guide";
import { parseVersionContent, type BriefContent } from "../app/domain/contracts";
import { briefFixture, briefV1Fixture, briefV3Fixture } from "./domain-fixtures";

it("serializes the creator document as styled HTML and readable plain text without app context", () => {
  const content: BriefContent = {
    ...briefFixture,
    schemaVersion: 2,
    preFilming: [{ title: "Lighting", detail: "Face a window." }],
    nonNegotiables: [{ rule: "Show the label.", reason: "Viewers can recognize the product." }],
    hookOptions: [{ angle: "Routine opener", line: "Try this first." }],
    reviewNotes: ["Private reviewer note"],
    beats: [{ ...briefFixture.beats[0]!, startMs: 65000, endMs: 72000, sourceSceneIds: ["private-source-id"] }],
  };
  const { html, text } = serializeBrief(content, filmingGuide, "https://briefs.example/safe-zone-reference.jpg");
  expect(html).toContain("AFFILIATE CREATOR BRIEF &amp; SCRIPT");
  expect(text).toContain("Sample cream — 'Daily routine' Concept");
  expect(html).toMatch(/<table[^>]*style="[^"]*border-collapse:collapse/u);
  expect(html.match(/<th scope="col"/gu)).toHaveLength(3);
  expect(html.match(/<tr\b/gu)).toHaveLength(2); // Header and adapted beat only, without an original-scene row.
  expect(html).toMatch(/<td[^>]*style="[^"]*border:1px solid/u);
  expect(html).toContain("Beat 1 (1:05 - 1:12)");
  expect(html).toContain("&quot;A light texture for your routine.&quot;");
  expect(text).toContain('Example line (optional, in your own words): "A light texture for your routine."');
  expect(text).toContain("1. Lighting: Face a window.");
  expect(text).toContain("1. Show the label: Viewers can recognize the product.");
  expect(text).toContain("5. CREATOR FILMING GUIDE: 4:5 FEED SAFE ZONE & SUBTITLES");
  expect(text).toContain("• Font Size:");
  expect(html).toContain('src="https://briefs.example/safe-zone-reference.jpg"');
  expect(html).toMatch(/Core Hook Mechanic:[\s\S]*<ul[^>]*>[\s\S]*Routine opener:[\s\S]*Try this first\./u);
  for (const document of [html, text]) {
    for (const omitted of [
      "private-source-id",
      "Private reviewer note",
      "Review notes",
      "Original reference",
      "Provenance",
      "<button",
      "<details",
      "<aside",
      "Supporting product claims",
    ])
      expect(document).not.toContain(omitted);
  }
});

it("escapes creator text in HTML while preserving quotes and newlines in plain text", () => {
  const content: BriefContent = {
    ...briefFixture,
    schemaVersion: 2,
    conceptName: '<img src=x onerror="alert(1)"> & reveal',
    beats: [
      {
        ...briefFixture.beats[0]!,
        talkingPoints: [{ point: "First line\nSecond line", suggestedLine: 'Say "hello" & <wave>.' }],
      },
    ],
  };
  const { html, text } = serializeBrief(content, filmingGuide);
  expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; reveal");
  expect(html).toContain("&quot;Say &quot;hello&quot; &amp; &lt;wave&gt;.&quot;");
  expect(html).not.toContain("<img");
  expect(text).toContain('<img src=x onerror="alert(1)"> & reveal');
  expect(text).toContain("First line\n  Second line");
  expect(text).toContain('"Say "hello" & <wave>."');
});

it("copies available legacy content and the current guide without missing-section notices", () => {
  const legacy = parseVersionContent("brief", 1, briefV1Fixture);
  const guide = { ...filmingGuide, title: "Current filming guide" };
  const result = serializeBrief(legacy, guide);
  expect(result.text).toContain("Beat 1 — Scene 1");
  for (const document of [result.html, result.text]) {
    expect(document).toContain("A light texture for your routine.");
    expect(document).toContain("5. Current filming guide");
    for (const missing of [
      "Created before",
      "Timing not recorded",
      "2. Pre-filming",
      "4. Mandatory",
      "Props",
      "Editing notes",
      "On-screen text",
    ])
      expect(document).not.toContain(missing);
  }
});

it("embeds a base64 image while keeping the public URL in the plain text", () => {
  const result = serializeBrief(
    { ...briefFixture, schemaVersion: 2 },
    filmingGuide,
    "https://briefs.example/safe-zone-reference.jpg",
    "data:image/jpeg;base64,YWJj",
  );
  expect(result.html).toContain('src="data:image/jpeg;base64,YWJj"');
  expect(result.text).toContain("https://briefs.example/safe-zone-reference.jpg");
  expect(result.text).not.toContain("data:");
});

it.each([null, "/private-image.jpg", "javascript:alert(1)", "data:image/png;base64,abc"])(
  "omits images without an absolute HTTP URL: %s",
  (url) => {
    const { html, text } = serializeBrief({ ...briefFixture, schemaVersion: 2 }, filmingGuide, url);
    expect(html).not.toContain("<img");
    expect(text).not.toContain("private-image");
    expect(html).toContain("Visual Reference Guide");
  },
);

it("keeps stored v1/v2 copies byte-for-byte compatible with the pre-v3 serializer", async () => {
  const { createHash } = await import("node:crypto");
  const content: BriefContent = {
    ...briefFixture,
    schemaVersion: 2,
    hookOptions: [{ angle: "A | B", line: 'Quoted "hook"\nnext' }],
    preFilming: [{ title: "Light", detail: "Window" }],
    nonNegotiables: [{ rule: "No filters.", reason: "Fair comparison" }],
  };
  // These fingerprints were recorded from the serializer before the v3 change.
  for (const [value, expected] of [
    [
      parseVersionContent("brief", 1, briefV1Fixture),
      "2fb578bff3f808c7a427e92bb9ca42cab43d03d1eee51b1d0c811ed0cf6305d0",
    ],
    [content, "72b941397ce4281fd79c5e5b3563779d4db2975808bc930527278e23e17de9d8"],
  ] satisfies Array<[BriefContent, string]>) {
    const copy = serializeBrief(value, filmingGuide, "https://example.com/guide.jpg", "data:image/jpeg;base64,YWJj");
    expect(createHash("sha256").update(`${copy.html}\0${copy.text}`).digest("hex")).toBe(expected);
  }
});

it.each([
  { content: parseVersionContent("brief", 1, briefV1Fixture), section: 5 },
  { content: parseVersionContent("brief", 2, briefFixture), section: 5 },
  { content: parseVersionContent("brief", 3, briefV3Fixture), section: 3 },
])(
  "numbers a renamed filming guide independently of its title for layout $content.schemaVersion",
  ({ content, section }) => {
    const copy = serializeBrief(content, { ...filmingGuide, title: "Updated framing & captions" });
    expect(copy.text).toContain(`${section}. Updated framing & captions`);
    expect(copy.html).toContain(`${section}. Updated framing &amp; captions`);
  },
);
