import type { BriefContent, BriefContentV3 } from "../domain/contracts";

export const briefTitle = "AFFILIATE CREATOR BRIEF & SCRIPT";
export const briefSectionTitles = [
  "1. Campaign overview & key requirements",
  "2. Pre-filming setup & preparation",
  "3. Scene-by-scene execution guide",
  "4. Mandatory creator non-negotiables",
] as const;
export const beatColumnTitles = [
  "Beat / Timeline",
  "Visual Action & Camera Framing",
  "Guided Talking Points (Use Your Own Voice)",
] as const;

export function briefLayoutPresentation(schemaVersion: BriefContent["schemaVersion"]) {
  switch (schemaVersion) {
    case 1:
      return {
        filmingGuideSection: 5,
        legacy: true,
        editorNotice:
          "This legacy brief has missing fields. Fill in the empty required fields and beat timings to save it in the current layout.",
      };
    case 2:
      return {
        filmingGuideSection: 5,
        legacy: false,
        editorNotice:
          "This draft converts the v2 layout to v3. These fields are dropped: format, audience, tone, core hook mechanic, key requirements, call to action. Carry anything needed into the setup, beats or rules before saving.",
      };
    case 3:
      return { filmingGuideSection: 3, legacy: false, editorNotice: null };
    default:
      throw schemaVersion satisfies never;
  }
}

export function briefFilmingGuideTitle(schemaVersion: BriefContent["schemaVersion"], title: string): string {
  return `${briefLayoutPresentation(schemaVersion).filmingGuideSection}. ${title}`;
}

export function briefRuleLabel(rule: string): string {
  return rule.replace(/[.:]\s*$/u, "");
}

export function briefConceptTitle(content: BriefContent): string {
  switch (content.schemaVersion) {
    case 1:
      return content.overview.product;
    case 2:
      return `${content.overview.product} — '${content.conceptName}' Concept`;
    case 3:
      return `${content.overview.product} — '${content.conceptName}' ${content.videoType}`;
    default:
      throw content satisfies never;
  }
}

export function briefTimestamp(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

export function briefBeatTitle(beat: BriefContent["beats"][number], index: number): string {
  return beat.startMs === null || beat.endMs === null
    ? `Beat ${index + 1}`
    : `Beat ${index + 1} (${briefTimestamp(beat.startMs)} - ${briefTimestamp(beat.endMs)})`;
}

export const briefV3Title = "AFFILIATE CREATOR BRIEF & SCRIPTS";
export const briefV3OverviewTitle = "1. Campaign Overview & Setup Instructions";
export const briefV3TalkingTitle = "Guided Talking Points (Deliver in Natural Voice)";
export const briefV3Guidance =
  "These are suggested lines, not a script to read word-for-word. Say it in your own words as long as you hit the same points.";
export function briefScriptTitle(content: BriefContentV3): string {
  return `2. Script Option: ${content.conceptName} (${content.scriptSummary})`;
}
export function briefDeliverables(content: BriefContentV3): string {
  return `1 ad. File naming: ${content.adCode || "AD-CODE"}_${content.creatorType || "CreatorType"}_CreatorName_v1 (bump the number only if you shoot more than one hook option).`;
}
export function briefSegmentText(
  segment: BriefContentV3["beats"][number]["talkingPoints"][number]["segments"][number],
): string {
  switch (segment.kind) {
    case "line":
      return `"${segment.text}"`;
    case "direction":
      return segment.text;
    case "onScreenText":
      return `On-screen text: "${segment.text}"`;
    default:
      throw segment.kind satisfies never;
  }
}
export function briefV3BeatTitle(beat: BriefContentV3["beats"][number], index: number): string {
  return `Beat ${index + 1} (${briefTimestamp(beat.startMs)} – ${briefTimestamp(beat.endMs)})`;
}
