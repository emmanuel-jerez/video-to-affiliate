import { createHash } from "node:crypto";
import { formText } from "./form";
import type { BriefGenerationOptions } from "./contracts";

export function briefOptionsFromForm(form: FormData) {
  return {
    closeness: "close" as const,
    adCode: formText(form, "adCode"),
    creatorType: formText(form, "creatorType"),
    offer: formText(form, "offer"),
    allowOnScreenText: formText(form, "allowOnScreenText") === "on",
  };
}

export function canonicalBriefOptions(options: BriefGenerationOptions) {
  return {
    adCode: options.adCode ?? "",
    allowOnScreenText: options.allowOnScreenText ?? false,
    closeness: options.closeness,
    creatorType: options.creatorType ?? "",
    offer: options.offer ?? "",
    targetDurationMs: options.targetDurationMs ?? null,
    tone: options.tone ?? null,
  } satisfies Record<keyof BriefGenerationOptions, unknown>;
}

export function briefOptionsDigest(options: BriefGenerationOptions): string {
  return createHash("sha256")
    .update(JSON.stringify(canonicalBriefOptions(options)))
    .digest("hex");
}
