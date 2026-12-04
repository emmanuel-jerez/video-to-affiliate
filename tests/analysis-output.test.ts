import { Effect } from "effect";
import { expect, it } from "vitest";
import { parseAnalysisOutput } from "../app/domain/analysis-output";
import { modelAnalysis } from "./video-analysis-fixture";

it("uses media duration, accepts integer milliseconds and cleans model text with a review note", async () => {
  const result = await Effect.runPromise(
    parseAnalysisOutput(
      JSON.stringify({
        ...modelAnalysis,
        scenes: [{ ...modelAnalysis.scenes[0], visualDescription: "Blue\u0000\ud800 sky 🌤", endMs: 12200 }],
      }),
      12000,
    ),
  );
  expect(result).toMatchObject({
    durationMs: 12000,
    scenes: [{ startMs: 0, endMs: 12000, visualDescription: "Blue sky 🌤", referenceFrameArtifactIds: [] }],
  });
  expect(result.reviewNotes).toEqual(
    expect.arrayContaining([expect.stringMatching(/cleaned/i), expect.stringMatching(/clamped/i)]),
  );
});
it("falls back to the model estimate, repairs only small overlaps, and notes both", async () => {
  const content = await Effect.runPromise(
    parseAnalysisOutput(
      JSON.stringify({
        ...modelAnalysis,
        scenes: [
          { ...modelAnalysis.scenes[0], id: "scene-1", endMs: 5000, onScreenText: [] },
          { ...modelAnalysis.scenes[0], id: "scene-2", startMs: 4951, onScreenText: [] },
        ],
      }),
      null,
    ),
  );
  expect(content.scenes.map((s) => [s.startMs, s.endMs])).toEqual([
    [0, 5000],
    [5000, 12000],
  ]);
  expect(content.reviewNotes).toEqual(
    expect.arrayContaining([expect.stringMatching(/estimate/), expect.stringMatching(/50 ms/)]),
  );
});
it("clamps captions with repaired scene bounds while retaining unaffected and optional times", async () => {
  const content = await Effect.runPromise(
    parseAnalysisOutput(
      JSON.stringify({
        ...modelAnalysis,
        scenes: [
          { ...modelAnalysis.scenes[0], endMs: 5000, onScreenText: [] },
          {
            ...modelAnalysis.scenes[0],
            id: "scene-2",
            startMs: 4951,
            endMs: 12200,
            onScreenText: [
              { text: "spanning", startMs: 4951, endMs: 12200 },
              { text: "early", endMs: 4975 },
              { text: "late", startMs: 12100 },
              { text: "unchanged", startMs: 6000, endMs: 11000 },
              { text: "untimed" },
            ],
          },
        ],
        transcript: [{ text: "Closing", startMs: 11900, endMs: 12200 }],
      }),
      12000,
    ),
  );
  expect(content.scenes[1]).toMatchObject({ startMs: 5000, endMs: 12000 });
  expect(content.scenes[1]?.onScreenText).toEqual([
    { text: "spanning", startMs: 5000, endMs: 12000 },
    { text: "early", endMs: 5000 },
    { text: "late", startMs: 12000 },
    { text: "unchanged", startMs: 6000, endMs: 11000 },
    { text: "untimed" },
  ]);
  expect(content.transcript).toEqual([{ text: "Closing", startMs: 11900, endMs: 12000 }]);
  expect(content.reviewNotes).toEqual(
    expect.arrayContaining([expect.stringMatching(/50 ms/), expect.stringMatching(/clamped/)]),
  );
});
it.each([
  { ...modelAnalysis, scenes: [{ ...modelAnalysis.scenes[0], startMs: 0.25 }] },
  { ...modelAnalysis, scenes: [{ ...modelAnalysis.scenes[0], endMs: 13001 }] },
  {
    ...modelAnalysis,
    scenes: [
      { ...modelAnalysis.scenes[0], endMs: 5000, onScreenText: [] },
      { ...modelAnalysis.scenes[0], id: "second", startMs: 4949, onScreenText: [] },
    ],
  },
  {
    ...modelAnalysis,
    scenes: [{ ...modelAnalysis.scenes[0], onScreenText: [{ text: "caption", startMs: 10000, endMs: 13000 }] }],
  },
  {
    ...modelAnalysis,
    scenes: [
      { ...modelAnalysis.scenes[0], endMs: 5000, onScreenText: [] },
      {
        ...modelAnalysis.scenes[0],
        id: "second",
        startMs: 4951,
        onScreenText: [{ text: "already outside the original scene", startMs: 4950, endMs: 6000 }],
      },
    ],
  },
  {
    ...modelAnalysis,
    scenes: [
      {
        ...modelAnalysis.scenes[0],
        endMs: 12200,
        onScreenText: [{ text: "already outside the original scene", startMs: 11000, endMs: 12201 }],
      },
    ],
  },
])("refuses invalid timing beyond the narrow repair allowances", async (value) => {
  expect(await Effect.runPromise(parseAnalysisOutput(JSON.stringify(value), 12000).pipe(Effect.flip))).toMatchObject({
    _tag: "AnalysisOutputError",
  });
});
it.each([12000, 12010])(
  "rejects a transcript start at %s when clamping its end would leave no duration",
  async (startMs) => {
    expect(
      await Effect.runPromise(
        parseAnalysisOutput(
          JSON.stringify({
            ...modelAnalysis,
            transcript: [{ text: "Closing", startMs, endMs: 12200 }],
          }),
          12000,
        ).pipe(Effect.flip),
      ),
    ).toMatchObject({ _tag: "AnalysisOutputError", paths: ["scenes", "transcript", "creative.whyItWorks"] });
  },
);
it("treats an excessive model duration estimate as retryable invalid output", async () => {
  expect(
    await Effect.runPromise(
      parseAnalysisOutput(JSON.stringify({ ...modelAnalysis, durationMs: 181000 }), null).pipe(Effect.flip),
    ),
  ).toMatchObject({ _tag: "AnalysisOutputError", paths: ["durationMs"] });
});
it("uses reported media duration even when the model estimates more than three minutes", async () => {
  const content = await Effect.runPromise(
    parseAnalysisOutput(JSON.stringify({ ...modelAnalysis, durationMs: 181000 }), 12000),
  );
  expect(content.durationMs).toBe(12000);
});
