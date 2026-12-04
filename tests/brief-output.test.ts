import { expect, it } from "vitest";
import { checkBriefQuality, parseBriefOutput } from "../app/domain/brief-output";
import { analysisFixture, briefV3Fixture as briefFixture, productFixture } from "./domain-fixtures";
import { storableJsonSchema } from "../app/domain/storable";
import { briefContentV3Schema } from "../app/domain/contracts";

const directionBrief = {
  ...briefFixture,
  beats: briefFixture.beats.map((beat) => ({ ...beat, visualActions: [], talkingPoints: [] })),
};

it.each([
  { text: "prefix", phrase: "fix", matched: false },
  { text: "FIX!", phrase: "fix", matched: true },
  { text: "It fixes things", phrase: "fix", matched: true },
  { text: "Try fixing things", phrase: "fix", matched: true },
  { text: "Try\nfixing things", phrase: "fix", matched: true },
  { text: "A\nfix\tclaim", phrase: "fix claim", matched: true },
  { text: "A prefix claim", phrase: "fix claim", matched: false },
  { text: "A FIX—CLAIM variation", phrase: "fix claim", matched: true },
  { text: "Fix a claim", phrase: "fix claim", matched: false },
  { text: "Refix it", phrase: "fix", matched: false },
  { text: "ÉCLAT!", phrase: "éclat", matched: true },
  { text: "Anything", phrase: "---", matched: false },
])("matches must-avoid '$phrase' at word starts in '$text': $matched", ({ text, phrase, matched }) => {
  const notes = checkBriefQuality({ ...briefFixture, conceptName: text }, { ...productFixture, mustAvoid: [phrase] });
  expect(notes).toEqual([
    "No hook options were provided.",
    ...(matched ? [`Review must-avoid phrase: ${phrase}`] : []),
  ]);
});

it("covers must-say content words in any order with stopwords omitted and inflections allowed", () => {
  const notes = checkBriefQuality(
    {
      ...briefFixture,
      preFilming: ["SHOW jars with visible labels."],
    },
    { ...productFixture, mustSay: ["Show the visible label on the jar"] },
  );
  expect(notes).toEqual(["No hook options were provided."]);
});

it.each(["action", "segment", "preFilming", "rule", "hook"])("accepts complete must-say in one %s", (field) => {
  const text = "Show jars with labels";
  const content = {
    ...briefFixture,
    hookOptions: [{ angle: "Routine", line: field === "hook" ? text : "Look closer" }],
    preFilming: field === "preFilming" ? [text] : [],
    beats: briefFixture.beats.map((beat) => ({
      ...beat,
      visualActions: field === "action" ? [text] : [],
      talkingPoints: field === "segment" ? [{ segments: [{ kind: "direction" as const, text }] }] : [],
      rules: field === "rule" ? [text] : [],
    })),
  };
  expect(checkBriefQuality(content, { ...productFixture, mustSay: ["Show the label on the jar"] })).toEqual([]);
});

it.each([
  { hooks: ["Only show labeled jars", "Look closer"], setup: [], covered: false },
  { hooks: ["Only show labeled jars", "ONLY showing jars with labels"], setup: [], covered: true },
  { hooks: ["Only show jars", "Only show labels"], setup: [], covered: false },
  { hooks: ["Only show labeled jars", "Only show mislabeled jars"], setup: [], covered: false },
  { hooks: ["Only show labeled jars", "Show labeled jars"], setup: [], covered: false },
  { hooks: ["Look closer", "Try this"], setup: ["Only show labeled jars"], covered: true },
])("counts optional hooks only when each independently covers the must-say: %j", ({ hooks, setup, covered }) => {
  const notes = checkBriefQuality(
    {
      ...directionBrief,
      preFilming: setup,
      hookOptions: hooks.map((line) => ({ angle: "Routine", line })),
    },
    { ...productFixture, mustSay: ["Only show the label on the jar"] },
  );
  expect(notes).toEqual(covered ? [] : ["Must-say coverage needs review: Only show the label on the jar"]);
});

it("does not combine segments to satisfy a must-say", () => {
  const content = {
    ...directionBrief,
    beats: briefFixture.beats.map((beat) => ({
      ...beat,
      visualActions: [],
      talkingPoints: [
        {
          segments: [
            { kind: "direction" as const, text: "Show the jar" },
            { kind: "line" as const, text: "Show the label" },
          ],
        },
      ],
    })),
  };
  expect(checkBriefQuality(content, { ...productFixture, mustSay: ["Show the label on the jar"] })).toContain(
    "Must-say coverage needs review: Show the label on the jar",
  );
});

it.each([
  { line: "Use a prefix", direction: "Fix it", covered: false },
  { line: "Fix it", direction: "Use a prefix", covered: false },
  { line: "Only show labels", direction: "Show labels", covered: false },
  { line: "No labels", direction: "Labels", covered: false },
  { line: "Do not show labels", direction: "Do show labels", covered: false },
  { line: "Never show labels", direction: "Show labels", covered: false },
  { line: "Show a label", direction: "Showing labels", covered: true },
  { line: "Label—JAR", direction: "Jars with labels", covered: true },
  { line: "the and on", direction: "", covered: true },
  { line: "---", direction: "", covered: true },
])("checks must-say '$line' against '$direction': $covered", ({ line, direction, covered }) => {
  expect(
    checkBriefQuality({ ...directionBrief, preFilming: [direction] }, { ...productFixture, mustSay: [line] }),
  ).toEqual(["No hook options were provided.", ...(covered ? [] : [`Must-say coverage needs review: ${line}`])]);
});

it("fills code-owned fields and flags quality issues without rejecting a usable brief", () => {
  const result = parseBriefOutput(JSON.stringify(briefFixture), analysisFixture, {
    ...productFixture,
    mustSay: ["Use only on dry skin"],
    mustAvoid: ["Hold jar"],
  });
  expect(result).toMatchObject({ ok: true, content: { beats: [{ id: "beat-1" }] } });
  if (!result.ok) throw new Error("Expected a usable brief");
  expect(result.content.reviewNotes).toEqual([
    "No hook options were provided.",
    "Review must-avoid phrase: Hold jar",
    "Must-say coverage needs review: Use only on dry skin",
  ]);
});

it.each([
  { beats: [{ ...briefFixture.beats[0], sourceSceneIds: ["missing"] }] },
  { beats: [{ ...briefFixture.beats[0], supportingClaimIds: ["unknown"] }] },
  { beats: [{ ...briefFixture.beats[0], startMs: -1 }] },
  { beats: [{ ...briefFixture.beats[0], endMs: 5001 }] },
  { beats: [{ ...briefFixture.beats[0], endMs: 0 }] },
  { beats: [{ ...briefFixture.beats[0], startMs: 0.5 }] },
  { beats: [briefFixture.beats[0], briefFixture.beats[0]] },
  { overview: null },
])("rejects structural failures for retry", (change) => {
  expect(parseBriefOutput(JSON.stringify({ ...briefFixture, ...change }), analysisFixture, productFixture).ok).toBe(
    false,
  );
});

it("rejects malformed JSON without exposing generated text in error paths", () => {
  expect(parseBriefOutput("secret provider text", analysisFixture, productFixture)).toEqual({ ok: false, paths: [] });
});

it("enforces configured angles on model output without narrowing the stored v3 schema", () => {
  const product = {
    ...productFixture,
    briefAngles: [{ name: "A closer look", description: "Show details" }],
  };
  expect(briefContentV3Schema.safeParse(briefFixture).success).toBe(true);
  expect(parseBriefOutput(JSON.stringify(briefFixture), analysisFixture, product)).toEqual({
    ok: false,
    paths: ["overview.angle.name"],
  });
  const content = {
    ...briefFixture,
    overview: { ...briefFixture.overview, angle: { name: "A closer look", reason: "The reference shows the label." } },
  };
  expect(parseBriefOutput(JSON.stringify(content), analysisFixture, product)).toMatchObject({
    ok: true,
    content: { overview: { angle: { name: "A closer look" } } },
  });
  expect(parseBriefOutput(JSON.stringify(briefFixture), analysisFixture, productFixture)).toMatchObject({ ok: true });
});

it("does not count an overview requirement or hidden claim ID as visible must-say coverage", () => {
  const hidden = parseBriefOutput(
    JSON.stringify({
      ...briefFixture,
      overview: { ...briefFixture.overview, concept: "label-only" },
      beats: [{ ...briefFixture.beats[0], supportingClaimIds: ["label-only"] }],
    }),
    analysisFixture,
    { ...productFixture, claims: [{ id: "label-only", text: "Light texture" }], mustSay: ["label-only"] },
  );
  expect(hidden).toMatchObject({
    ok: true,
    content: { reviewNotes: expect.arrayContaining(["Must-say coverage needs review: label-only"]) },
  });
});

it("cleans raw and JSON-escaped unsupported text and keeps ordinary Unicode", () => {
  const raw = JSON.stringify({ ...briefFixture, conceptName: "A\u0000\ud800😀", reviewNotes: ["model-owned note"] });
  const result = parseBriefOutput(raw.replace("Daily routine", "Daily\u0000 routine"), analysisFixture, productFixture);
  expect(result).toMatchObject({ ok: true, content: { conceptName: "A😀" } });
  if (!result.ok) throw new Error("Expected usable output");
  expect(storableJsonSchema.safeParse(result.content).success).toBe(true);
  expect(result.content.reviewNotes).toContain(
    "Model text was cleaned to remove unsupported characters (NUL or lone UTF-16 surrogates).",
  );
  expect(result.content.reviewNotes).not.toContain("model-owned note");
});

it("flags long spoken lines and conservative phrase matches, allowing multiple lines", () => {
  const result = parseBriefOutput(
    JSON.stringify({
      ...briefFixture,
      hookOptions: [{ angle: "Routine", line: "Look closer" }],
      beats: [
        {
          ...briefFixture.beats[0],
          visualActions: ["Close up. No smiling."],
          talkingPoints: [
            {
              segments: [
                {
                  kind: "line",
                  text: "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twenty-one\nAnother line",
                },
              ],
            },
          ],
        },
      ],
      preFilming: ["Use only on dry skin."],
    }),
    analysisFixture,
    { ...productFixture, mustSay: ["Use only on dry skin"], mustAvoid: ["smiling"] },
  );
  expect(result).toMatchObject({ ok: true });
  if (!result.ok) throw new Error("Expected usable output");
  expect(result.content.reviewNotes).toEqual([
    "beat-1, talking point 1: spoken line exceeds 20 words.",
    "Review must-avoid phrase: smiling",
  ]);
});

it("flags disallowed on-screen text defensively and scans offer, rules and segments", () => {
  const content = {
    ...briefFixture,
    offer: "bad offer",
    beats: briefFixture.beats.map((beat) => ({
      ...beat,
      rules: ["bad rule"],
      talkingPoints: [{ segments: [{ kind: "onScreenText" as const, text: "bad caption" }] }],
    })),
  };
  const notes = checkBriefQuality(content, { ...productFixture, mustAvoid: ["bad offer", "bad rule", "bad caption"] });
  expect(notes).toEqual([
    "No hook options were provided.",
    "adapted-opening, talking point 1: on-screen text was not enabled.",
    "Review must-avoid phrase: bad offer",
    "Review must-avoid phrase: bad rule",
    "Review must-avoid phrase: bad caption",
  ]);
});
