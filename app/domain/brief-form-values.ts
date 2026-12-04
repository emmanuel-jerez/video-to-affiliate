import type { BriefContent, BriefContentV3 } from "./contracts";

export type BriefBeatValues = Omit<BriefContentV3["beats"][number], "startMs" | "endMs" | "talkingPoints"> & {
  startMs: string;
  endMs: string;
  talkingPoints: Array<{ segments: Array<{ kind: string; text: string }> }>;
};
export type BriefFormValues = Omit<BriefContentV3, "beats" | "reviewNotes"> & {
  beats: BriefBeatValues[];
  reviewNotes: Array<{ text: string; keep: boolean }>;
};
export type BriefFormErrors = Record<string, string>;

export function briefGenerationFields(content: BriefContent): Pick<BriefContentV3, "adCode" | "creatorType" | "offer"> {
  switch (content.schemaVersion) {
    case 1:
    case 2:
      return { adCode: "", creatorType: "", offer: "" };
    case 3:
      return { adCode: content.adCode, creatorType: content.creatorType, offer: content.offer };
    default:
      throw content satisfies never;
  }
}

export function briefFormValues(content: BriefContent): BriefFormValues {
  const reviewNotes = (content.reviewNotes ?? []).map((text) => ({ text, keep: true }));
  const seconds = (milliseconds: number | null) =>
    milliseconds === null ? "" : `${Math.floor(milliseconds / 1000)}.${String(milliseconds % 1000).padStart(3, "0")}`;
  switch (content.schemaVersion) {
    case 3:
      return {
        ...content,
        reviewNotes,
        beats: content.beats.map((beat) => ({ ...beat, startMs: seconds(beat.startMs), endMs: seconds(beat.endMs) })),
      };
    case 1:
    case 2:
      return {
        conceptName: content.conceptName ?? "",
        videoType: "",
        scriptSummary: "",
        adCode: "",
        creatorType: "",
        offer: "",
        overview: {
          product: content.overview.product,
          concept: content.overview.visualConcept,
          angle: content.overview.angle ?? { name: "", reason: "" },
        },
        hookOptions: content.hookOptions ?? [],
        preFilming: [
          ...(content.preFilming ?? []).map((item) => `${item.title}: ${item.detail}`),
          ...(content.nonNegotiables ?? []).map((item) => `${item.rule}: ${item.reason}`),
        ],
        beats: content.beats.map((beat) => ({
          ...beat,
          startMs: seconds(beat.startMs),
          endMs: seconds(beat.endMs),
          talkingPoints: beat.talkingPoints.map((point) => ({
            segments: [
              { kind: "direction", text: point.point },
              ...(point.suggestedLine === "" ? [] : [{ kind: "line", text: point.suggestedLine }]),
            ],
          })),
          rules: [],
        })),
        reviewNotes,
      };
    default:
      throw content satisfies never;
  }
}
