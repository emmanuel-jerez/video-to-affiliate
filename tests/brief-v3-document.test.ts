import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { BriefDocument } from "../app/components/brief-document";
import { serializeBrief } from "../app/components/brief-copy";
import { filmingGuide } from "../app/components/filming-guide";
import { analysisFixture, briefV3Fixture } from "./domain-fixtures";
import type { BriefContent } from "../app/domain/contracts";

const content: Extract<BriefContent, { schemaVersion: 3 }> = {
  ...briefV3Fixture,
  schemaVersion: 3,
  conceptName: "The Fifth Round",
  videoType: "Price-Guess Video",
  scriptSummary: "price-guess game, then a hard stop",
  preFilming: ["Tripod", "Keep the gel visible"],
  hookOptions: [{ angle: "Private angle", line: "Guess the price" }],
  beats: briefV3Fixture.beats.map((beat) => ({
    ...beat,
    rules: ["Never say a price"],
    talkingPoints: [
      {
        segments: [
          { kind: "line", text: "And this one?" },
          { kind: "direction", text: "Pause" },
          { kind: "onScreenText", text: "$25?" },
          { kind: "line", text: "$0." },
        ],
      },
    ],
  })),
};
it.each([null, "https://example.com/reference?x=1&y=2"])(
  "renders and copies the Fifth Round layout, example URL %s",
  (exampleUrl) => {
    const html = renderToStaticMarkup(createElement(BriefDocument, { content, analysis: analysisFixture, exampleUrl }));
    const copy = serializeBrief(
      content,
      filmingGuide,
      "https://example.com/guide.jpg",
      "data:image/jpeg;base64,YWJj",
      exampleUrl,
    );
    for (const doc of [html, copy.html, copy.text]) {
      const text = doc
        .replaceAll("&amp;", "&")
        .replaceAll("&#x27;", "'")
        .replaceAll("&#39;", "'")
        .replaceAll("&quot;", '"');
      const order = [
        "AFFILIATE CREATOR BRIEF & SCRIPTS",
        "Sample cream — 'The Fifth Round' Price-Guess Video",
        "1. Campaign Overview & Setup Instructions",
        "Pre-Filming Setup",
        "Tripod",
        "Deliverables",
        "2. Script Option: The Fifth Round (price-guess game, then a hard stop)",
        "These are suggested lines, not a script to read word-for-word.",
        "Beat 1 (0:00 – 0:05)",
        'Option 1: "Guess the price"',
        '"And this one?"',
        "Pause",
        'On-screen text: "$25?"',
        '"$0."',
        "Never say a price",
        "3. CREATOR FILMING GUIDE",
      ].map((value) => text.indexOf(value));
      expect(order.every((index) => index >= 0)).toBe(true);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(text).toContain(
        "1 ad. File naming: AD-CODE_CreatorType_CreatorName_v1 (bump the number only if you shoot more than one hook option).",
      );
      expect(text.includes("EXAMPLE LINK:")).toBe(exampleUrl !== null);
      if (exampleUrl) expect(text).toContain(exampleUrl);
      expect(text).not.toContain("Mandatory creator non-negotiables");
      expect(text).not.toContain("Call to action</h");
    }
    expect(html).toContain("<details><summary>Original reference");
    expect(copy.html).not.toContain("Original reference");
    expect(copy.text).not.toContain("Private angle");
    if (exampleUrl) expect(copy.html).toContain(`<a href="${exampleUrl.replaceAll("&", "&amp;")}">`);
    expect(copy.html).toContain('src="data:image/jpeg;base64,YWJj"');
  },
);

it("uses entered naming fields, escapes segments, and keeps hook options on beat one", () => {
  const first = content.beats[0]!;
  const edited: BriefContent = {
    ...content,
    adCode: "EG-051",
    creatorType: "Retainer",
    beats: [
      { ...first, endMs: 2000 },
      {
        ...first,
        id: "second",
        startMs: 2000,
        endMs: 5000,
        talkingPoints: [{ segments: [{ kind: "line", text: '<script>"quoted" & text\nnext</script>' }] }],
      },
    ],
  };
  const copy = serializeBrief(edited, filmingGuide);
  expect(copy.text).toContain("File naming: EG-051_Retainer_CreatorName_v1");
  expect(copy.text.match(/Option 1:/gu)).toHaveLength(1);
  expect(copy.html.match(/Option 1:/gu)).toHaveLength(1);
  expect(copy.html).not.toContain("<script>");
  expect(copy.html).toContain("&lt;script&gt;&quot;quoted&quot; &amp; text");
  expect(copy.text).toContain('"<script>"quoted" & text\n  next</script>"');
});
