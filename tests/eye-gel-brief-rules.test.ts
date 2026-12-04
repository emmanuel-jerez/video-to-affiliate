import { describe, expect, it } from "vitest";
import { checkBriefReferences } from "../app/domain/contracts";
import { sampleAnalysis, sampleBriefFor, sampleProduct, sampleProductV2 } from "../app/domain/fixtures";

function collectStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(collectStrings);
  if (value !== null && typeof value === "object") return Object.values(value).flatMap(collectStrings);
  return [];
}

describe("hand-written eye gel sample brief", () => {
  const brief = sampleBriefFor(sampleAnalysis, sampleProduct);
  const strings = collectStrings(brief);
  const text = strings.join("\n");

  it("1. offers short suggested dialogue, leaving some points without an example line", () => {
    expect(brief.beats.length).toBeGreaterThan(0);
    for (const segment of brief.beats
      .flatMap((beat) => beat.talkingPoints.flatMap((point) => point.segments))
      .filter((segment) => segment.kind === "line")) {
      const words = segment.text.trim().match(/\S+/gu) ?? [];
      expect(words.length).toBeLessThanOrEqual(12);
    }
    expect(
      brief.beats.some((beat) =>
        beat.talkingPoints.some((point) => point.segments.every((segment) => segment.kind !== "line")),
      ),
    ).toBe(true);
  });

  it("2. frames bags and lines as aging, without tiredness or sleep framing", () => {
    expect(text).toMatch(/\bnatural aging\b/iu);
    expect(text).not.toMatch(
      /\b(?:tired(?:ness)?|sleep(?:ing)?|slept|rested|awake|morning[-\s]+eyes|fatigue(?:d)?)\b/iu,
    );
  });

  it("3. uses look-only language without physical or structural claim words", () => {
    // Configured angle names are metadata; their lines and all creator instructions remain claim-checked.
    const claimText = collectStrings({ ...brief, hookOptions: brief.hookOptions.map(({ line }) => ({ line })) }).join(
      "\n",
    );
    expect(claimText).not.toMatch(
      /\b(?:physical(?:ly)?|structural(?:ly)?|eliminat(?:e|es|ed|ing|ion)|fix(?:es|ed|ing)?|repair(?:s|ed|ing)?)\b/iu,
    );
  });

  it("4. avoids sales and urgency while allowing the money-back guarantee", () => {
    expect(text).not.toMatch(
      /\b(?:sales?|discounts?|promo(?:tional)? codes?|limited[-\s]+time|free shipping|sell(?:s|ing)? out|sold out|in stock|stock urgency)\b/iu,
    );
    expect(text).toMatch(/\b60[-\s]day money[-\s]back guarantee\b/iu);
    expect(
      brief.beats
        .at(-1)
        ?.talkingPoints.flatMap((point) => point.segments)
        .filter((segment) => segment.kind === "line")
        .map((segment) => segment.text)
        .join(" "),
    ).toMatch(/\b60[-\s]day money[-\s]back guarantee\b/iu);
  });

  it("5. includes the correct product, amount, dry time, expression and link destination", () => {
    for (const fact of [
      /\bInstant Lift Eye Gel\b/iu,
      /\bgrain[-\s]of[-\s]rice amount\b/iu,
      /\b5 minutes\b/iu,
      /\bexpressionless\b/iu,
      /\bBeauty Co\.'s site\b/iu,
    ])
      expect(text).toMatch(fact);
    expect(
      brief.beats
        .at(-1)
        ?.talkingPoints.flatMap((point) => point.segments)
        .map((segment) => segment.text)
        .join(" "),
    ).toMatch(/\bBeauty Co\.'s site\b/iu);
    expect(text).not.toMatch(/\b(?:pea|Instant Eye Lift|TikTok|Target)\b/iu);
  });

  it("6. addresses women 45 to 65 and directs an age callout in the first 3 seconds", () => {
    expect(brief.preFilming.join(" ")).toMatch(/\bwomen\b/iu);
    expect(brief.preFilming.join(" ")).toMatch(/\b45\b/u);
    expect(brief.preFilming.join(" ")).toMatch(/\b65\b/u);
    const first = brief.beats[0];
    expect(first).toBeDefined();
    if (!first) throw new Error("Expected an opening scene");
    expect(first.endMs - first.startMs).toBeLessThanOrEqual(3000);
    expect(
      first.talkingPoints
        .flatMap((point) =>
          point.segments.filter((segment) => segment.kind === "direction").map((segment) => segment.text),
        )
        .join(" "),
    ).toMatch(/\bsay your age\b/iu);
    expect(
      first.talkingPoints
        .flatMap((point) =>
          point.segments.filter((segment) => segment.kind === "direction").map((segment) => segment.text),
        )
        .join(" "),
    ).toMatch(/\bfirst 3 seconds\b/iu);
  });

  it("7. forbids smiling and directs a neutral or expressionless face in every face shot", () => {
    for (const value of strings) {
      const withoutNegatedSmiling = value.replace(/\b(?:no|never|without)\s+smil\w*\b/giu, "");
      expect(withoutNegatedSmiling).not.toMatch(/\b\w*smil\w*\b/iu);
    }
    // Selfie/front-camera views, face/under-eye views and medium close-ups show the face.
    // Product-only or fingertip-only close-ups and wider shots alone don't imply a face.
    const faceScenes = brief.beats.filter((scene) =>
      /\b(?:selfie|front-camera|face|under-eye|medium close-up)\b/iu.test(scene.visualActions.join(" ")),
    );
    expect(faceScenes.length).toBeGreaterThan(0);
    for (const scene of faceScenes)
      expect(scene.visualActions.join(" ")).toMatch(/\b(?:keep|stay|wait)\b[^.!?]*\b(?:neutral|expressionless)\b/iu);
  });

  it("8. cites approved claims and excludes unapproved claim phrases", () => {
    expect(checkBriefReferences(brief, sampleAnalysis, sampleProduct)).toEqual([]);
    expect(text).not.toMatch(/\b(?:doesn't crack|flexible all day)\b/iu);
  });

  it("9. names an approved angle and explains why it matches the reference", () => {
    expect(brief.overview.angle.name).toMatch(
      /\b(?:needle-free|med-spa|concealer and canvas prep|only hydrates|physical contrast|aging milestone)\b/iu,
    );
    expect(brief.overview.angle.reason).toMatch(/\bbecause\b/iu);
    for (const hook of brief.hookOptions)
      expect(sampleProductV2.briefAngles.map((angle) => angle.name)).toContain(hook.angle);
  });

  it("suggests no on-screen text in any scene", () => {
    expect(brief.beats.length).toBeGreaterThan(0);
    for (const segment of brief.beats.flatMap((beat) => beat.talkingPoints.flatMap((point) => point.segments)))
      expect(segment.kind).not.toBe("onScreenText");
  });
});
