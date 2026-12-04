import { briefContentV3Schema, type AnalysisContent, type BriefContent, type ProductProfile } from "./contracts";
import { formText } from "./form";
import { briefFormValues, type BriefFormErrors, type BriefFormValues } from "./brief-form-values";
import { STORABLE_TEXT_MESSAGE } from "./storable";

function indices(form: FormData, prefix: string): number[] {
  const found = new Set<number>();
  for (const name of form.keys()) {
    if (!name.startsWith(`${prefix}.`)) continue;
    const index = name.slice(prefix.length + 1).split(".")[0] ?? "";
    if (/^(0|[1-9]\d*)$/u.test(index) && Number.isSafeInteger(Number(index))) found.add(Number(index));
  }
  return [...found].sort((a, b) => a - b);
}
export function readBriefForm(form: FormData, content: BriefContent): BriefFormValues {
  const original = briefFormValues(content);
  const normalizeNewlines = (value: string) => value.replace(/\r\n?/gu, "\n");
  const text = (name: string) => {
    const value = formText(form, name);
    const previous = name
      .split(".")
      .reduce<unknown>(
        (row, key) =>
          row !== null && typeof row === "object" && Object.hasOwn(row, key) ? Reflect.get(row, key) : undefined,
        original,
      );
    // Browsers normalize textarea and submitted newlines; keep an unchanged field's stored spelling.
    return typeof previous === "string" && normalizeNewlines(value) === normalizeNewlines(previous) ? previous : value;
  };
  const selected = (prefix: string) =>
    indices(form, prefix)
      .map((index) => text(`${prefix}.${index}`))
      .filter(Boolean);
  return {
    conceptName: text("conceptName"),
    videoType: text("videoType"),
    scriptSummary: text("scriptSummary"),
    adCode: text("adCode"),
    creatorType: text("creatorType"),
    offer: text("offer"),
    overview: {
      product: text("overview.product"),
      concept: text("overview.concept"),
      angle: { name: text("overview.angle.name"), reason: text("overview.angle.reason") },
    },
    hookOptions: indices(form, "hookOptions").map((index) => ({
      angle: text(`hookOptions.${index}.angle`),
      line: text(`hookOptions.${index}.line`),
    })),
    preFilming: indices(form, "preFilming").map((index) => text(`preFilming.${index}`)),
    beats: indices(form, "beats").map((index) => {
      const prefix = `beats.${index}`;
      return {
        id: text(`${prefix}.id`),
        label: text(`${prefix}.label`),
        startMs: text(`${prefix}.startMs`),
        endMs: text(`${prefix}.endMs`),
        sourceSceneIds: selected(`${prefix}.sourceSceneIds`),
        visualActions: indices(form, `${prefix}.visualActions`).map((index) =>
          text(`${prefix}.visualActions.${index}`),
        ),
        talkingPoints: indices(form, `${prefix}.talkingPoints`).map((point) => ({
          segments: indices(form, `${prefix}.talkingPoints.${point}.segments`).map((segment) => ({
            kind: text(`${prefix}.talkingPoints.${point}.segments.${segment}.kind`),
            text: text(`${prefix}.talkingPoints.${point}.segments.${segment}.text`),
          })),
        })),
        rules: indices(form, `${prefix}.rules`).map((index) => text(`${prefix}.rules.${index}`)),
        supportingClaimIds: selected(`${prefix}.supportingClaimIds`),
      };
    }),
    reviewNotes: original.reviewNotes.map((note, index) => ({
      text: note.text,
      keep: formText(form, `reviewNotes.${index}`) === "keep",
    })),
  };
}

export function parseBriefForm(values: BriefFormValues, analysis: AnalysisContent, product: ProductProfile) {
  // Keep an empty or malformed time distinct from a real zero; the v3 schema rejects NaN.
  const milliseconds = (value: string) => {
    const match = /^(\d+)(?:\.(\d+))?$/u.exec(value.trim());
    if (!match) return NaN;
    const [, seconds = "", fraction = ""] = match;
    // Keep integer milliseconds exact even at the schema's largest safe timestamp.
    return (
      Number(seconds) * 1000 + Number(fraction.slice(0, 3).padEnd(3, "0")) + (Number(fraction[3] ?? "0") >= 5 ? 1 : 0)
    );
  };
  const parsed = briefContentV3Schema.safeParse({
    ...values,
    reviewNotes: values.reviewNotes.filter((note) => note.keep).map((note) => note.text),
    beats: values.beats.map((beat) => ({
      ...beat,
      startMs: milliseconds(beat.startMs),
      endMs: milliseconds(beat.endMs),
    })),
  });
  const errors: BriefFormErrors = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const path = issue.path.join(".");
      if (errors[path] !== STORABLE_TEXT_MESSAGE)
        errors[path] =
          issue.code === "too_small" && issue.path.at(-3) === "segments"
            ? "Enter text for this segment."
            : issue.message;
    }
    return { success: false as const, errors };
  }
  parsed.data.beats.forEach((beat, index) => {
    if (beat.sourceSceneIds.some((id) => !analysis.scenes.some((scene) => scene.id === id)))
      errors[`beats.${index}.sourceSceneIds`] = "Choose scenes from this brief's reference analysis.";
    if (beat.supportingClaimIds.some((id) => !product.claims.some((claim) => claim.id === id)))
      errors[`beats.${index}.supportingClaimIds`] = "Choose claims from this brief's saved product.";
    if (beat.endMs > analysis.durationMs) errors[`beats.${index}.endMs`] = "End must be within the reference duration.";
  });
  return Object.keys(errors).length
    ? { success: false as const, errors }
    : { success: true as const, content: parsed.data };
}

function changeRows<T>(rows: T[], operation: string, index: number, create: () => T) {
  if (operation === "add") {
    rows.push(create());
    return true;
  }
  if (!Number.isSafeInteger(index) || index < 0 || index >= rows.length) return false;
  if (operation === "remove") {
    rows.splice(index, 1);
    return true;
  }
  const next = operation === "up" ? index - 1 : operation === "down" ? index + 1 : -1;
  if (next < 0 || next >= rows.length) return false;
  const [row] = rows.splice(index, 1);
  if (row === undefined) return false;
  rows.splice(next, 0, row);
  return true;
}

export function changeBriefForm(values: BriefFormValues, intent: string): boolean {
  if (intent === "preview") return true;
  const [operation = "", collection, position = "", pointPosition = "", segmentPosition = ""] = intent.split(":");
  const index = Number(position);
  switch (collection) {
    case "hookOptions":
      return changeRows(values.hookOptions, operation, index, () => ({ angle: "", line: "" }));
    case "preFilming":
      return changeRows(values.preFilming, operation, index, () => "");
    case "beats":
      return changeRows(values.beats, operation, index, () => ({
        id: crypto.randomUUID(),
        label: "",
        startMs: "",
        endMs: "",
        sourceSceneIds: [],
        visualActions: [""],
        talkingPoints: [{ segments: [{ kind: "line", text: "" }] }],
        rules: [],
        supportingClaimIds: [],
      }));
    case "talkingPoints": {
      const beat = values.beats[index];
      return beat
        ? changeRows(beat.talkingPoints, operation, Number(pointPosition), () => ({
            segments: [{ kind: "line", text: "" }],
          }))
        : false;
    }
    case "segments": {
      const point = values.beats[index]?.talkingPoints[Number(pointPosition)];
      return point
        ? changeRows(point.segments, operation, Number(segmentPosition), () => ({ kind: "line", text: "" }))
        : false;
    }
    case "visualActions":
    case "rules": {
      const beat = values.beats[index];
      return beat ? changeRows(beat[collection], operation, Number(pointPosition), () => "") : false;
    }
    default:
      return false;
  }
}
