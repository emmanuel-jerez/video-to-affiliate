import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { BriefDocument } from "../app/components/brief-document";
import { parseVersionContent, type BriefContent } from "../app/domain/contracts";
import { analysisFixture, briefFixture, briefV1Fixture } from "./domain-fixtures";

const content: BriefContent = {
  ...briefFixture,
  schemaVersion: 2,
  hookOptions: [{ angle: "Routine opener", line: "Try this first." }],
  preFilming: [{ title: "Lighting", detail: "Face a window." }],
  nonNegotiables: [{ rule: "Show the label.", reason: "Viewers can recognize the product." }],
};

it("renders Kai's five sections with a three-column beat table and reference details", () => {
  const html = renderToStaticMarkup(createElement(BriefDocument, { content, analysis: analysisFixture }));
  expect(html).toContain("AFFILIATE CREATOR BRIEF &amp; SCRIPT");
  expect(html).toContain("Sample cream — &#x27;Daily routine&#x27; Concept");
  for (const heading of [
    "1. Campaign overview &amp; key requirements",
    "2. Pre-filming setup &amp; preparation",
    "3. Scene-by-scene execution guide",
    "4. Mandatory creator non-negotiables",
    "5. CREATOR FILMING GUIDE: 4:5 FEED SAFE ZONE &amp; SUBTITLES",
  ])
    expect(html).toContain(heading);
  expect(html).toContain("<li><strong>Selected Angle:</strong> Daily routine: The reference demonstrates a routine.");
  expect(html).toMatch(/Core Hook Mechanic:[\s\S]*<ul>[\s\S]*Routine opener: Try this first\./u);
  expect(html).toContain("<ol><li><strong>Lighting:</strong> Face a window.</li></ol>");
  expect(html.match(/scope="col"/gu)).toHaveLength(3);
  expect(html).toContain("Visual Action &amp; Camera Framing");
  expect(html).toContain("Guided Talking Points (Use Your Own Voice)");
  expect(html).toContain("Beat 1 (0:00 - 0:05)");
  expect(html).toContain("Example line (optional, in your own words)");
  expect(html).toContain("&quot;A light texture for your routine.&quot;");
  expect(html).toContain("<details><summary>Original reference");
  expect(html).toContain("Try this routine.");
  expect(html).toContain("<li><strong>Show the label:</strong> Viewers can recognize the product.</li>");
  expect(html).toMatch(/<img[^>]*alt="[^"]+"[^>]*>/u);
  for (const omitted of ["Props", "On-screen text", "Editing notes", "Supporting product claims", "texture</li>"])
    expect(html).not.toContain(omitted);
});

it("keeps legacy content and the fixed guide while skipping missing sections and timings", () => {
  const legacy = parseVersionContent("brief", 1, briefV1Fixture);
  const html = renderToStaticMarkup(createElement(BriefDocument, { content: legacy, analysis: analysisFixture }));
  expect(html).toContain("Created before the new brief layout");
  expect(html).toContain("A light texture for your routine.");
  expect(html).toContain("Beat 1<p>Scene 1</p>");
  expect(html).toContain("5. CREATOR FILMING GUIDE");
  for (const missing of ["2. Pre-filming", "4. Mandatory", "Selected Angle", "Timing not recorded", "null"])
    expect(html).not.toContain(missing);
});
