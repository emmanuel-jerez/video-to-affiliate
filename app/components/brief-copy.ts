import type { BriefContent } from "../domain/contracts";
import type { FilmingGuide } from "./filming-guide";
import {
  briefV3Title,
  briefV3OverviewTitle,
  briefV3TalkingTitle,
  briefV3Guidance,
  briefScriptTitle,
  briefDeliverables,
  briefSegmentText,
  briefV3BeatTitle,
  beatColumnTitles,
  briefBeatTitle,
  briefConceptTitle,
  briefRuleLabel,
  briefSectionTitles,
  briefTitle,
  briefFilmingGuideTitle,
} from "./brief-presentation";

export type CopiedBrief = { html: string; text: string };

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function inline(value: string): CopiedBrief {
  return { html: `<span style="white-space:pre-wrap">${escapeHtml(value)}</span>`, text: value };
}

function labeled(label: string, value: string): CopiedBrief {
  return { html: `<strong>${escapeHtml(label)}:</strong> ${inline(value).html}`, text: `${label}: ${value}` };
}

function list(items: CopiedBrief[], numbered = false): CopiedBrief {
  const tag = numbered ? "ol" : "ul";
  return {
    html: `<${tag} style="margin:8px 0;padding-left:24px">${items.map((item) => `<li style="margin:6px 0">${item.html}</li>`).join("")}</${tag}>`,
    text: items
      .map((item, index) => `${numbered ? `${index + 1}.` : "•"} ${item.text.replaceAll("\n", "\n  ")}`)
      .join("\n"),
  };
}

function heading(value: string, level: 1 | 2 | 3): CopiedBrief {
  return {
    html: `<h${level} style="font-size:${level === 1 ? 20 : level === 2 ? 14 : 12}pt;line-height:1.3;margin:20px 0 10px">${escapeHtml(value)}</h${level}>`,
    text: value,
  };
}

function paragraph(value: string): CopiedBrief {
  return { html: `<p style="margin:8px 0;white-space:pre-wrap">${escapeHtml(value)}</p>`, text: value };
}

function publicUrl(value: string | null): string | null {
  if (value === null) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

// Only creator-facing fields enter this document. Reference scenes and review context
// cannot leak through a DOM selection or a change to the surrounding page.
function legacyParts(content: Exclude<BriefContent, { schemaVersion: 3 }>): CopiedBrief[] {
  const overview = content.overview;
  const parts: CopiedBrief[] = [
    heading(briefTitle, 1),
    paragraph(briefConceptTitle(content)),
    heading(briefSectionTitles[0], 2),
  ];
  const overviewItems = [labeled("Product", overview.product), labeled("Visual Concept", overview.visualConcept)];
  if (overview.angle) overviewItems.push(labeled("Selected Angle", `${overview.angle.name}: ${overview.angle.reason}`));
  if (overview.format) overviewItems.push(labeled("Format", overview.format));
  overviewItems.push(labeled("Target Audience", overview.audience));
  if (overview.tone) overviewItems.push(labeled("Tone", overview.tone));
  const hook = labeled("Core Hook Mechanic", overview.hookMechanic);
  if (content.hookOptions?.length) {
    const options = list(content.hookOptions.map((option) => labeled(option.angle, option.line)));
    hook.html += options.html;
    hook.text += `\n${options.text}`;
  }
  overviewItems.push(hook);
  overviewItems.push(...(overview.keyRequirements ?? []).map((requirement) => labeled("Key requirement", requirement)));
  parts.push(list(overviewItems));
  if (content.preFilming !== null) {
    parts.push(
      heading(briefSectionTitles[1], 2),
      list(
        content.preFilming.map((item) => labeled(item.title, item.detail)),
        true,
      ),
    );
  }
  parts.push(heading(briefSectionTitles[2], 2));
  const cellStyle =
    "border:1px solid #777;padding:10px;vertical-align:top;text-align:left;white-space:normal;overflow-wrap:anywhere";
  const rows = content.beats.map((beat, index) => {
    const title = briefBeatTitle(beat, index);
    const actions = list(beat.visualActions.map(inline));
    const talkingPoints = list(
      beat.talkingPoints.map((point) => {
        const context = inline(point.point);
        if (!point.suggestedLine) return context;
        const line = paragraph(`Example line (optional, in your own words): "${point.suggestedLine}"`);
        return { html: context.html + line.html, text: `${context.text}\n${line.text}` };
      }),
    );
    return {
      html: `<tr><th scope="row" style="${cellStyle};width:24%">${escapeHtml(title)}${paragraph(beat.label).html}</th><td style="${cellStyle}">${actions.html}</td><td style="${cellStyle}">${talkingPoints.html}</td></tr>`,
      text: `${title} — ${beat.label}\n${beatColumnTitles[1]}\n${actions.text}\n${beatColumnTitles[2]}\n${talkingPoints.text}`,
    };
  });
  parts.push({
    html: `<table border="1" cellpadding="10" cellspacing="0" style="width:100%;border-collapse:collapse;table-layout:fixed"><thead><tr>${beatColumnTitles.map((title) => `<th scope="col" style="${cellStyle};background-color:#edf3ef">${escapeHtml(title)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => row.html).join("")}</tbody></table>`,
    text: rows.map((row) => row.text).join("\n\n"),
  });
  parts.push(heading("Call to action", 3), paragraph(content.callToAction));
  if (content.nonNegotiables !== null) {
    parts.push(
      heading(briefSectionTitles[3], 2),
      list(
        content.nonNegotiables.map((item) => labeled(briefRuleLabel(item.rule), item.reason)),
        true,
      ),
    );
  }
  return parts;
}

function v3Parts(content: Extract<BriefContent, { schemaVersion: 3 }>, exampleUrl: string | null): CopiedBrief[] {
  const parts = [heading(briefV3Title, 1), paragraph(briefConceptTitle(content))];
  if (exampleUrl) {
    const example = labeled("EXAMPLE LINK", exampleUrl);
    example.html = `<strong>EXAMPLE LINK:</strong> <a href="${escapeHtml(exampleUrl)}">${inline(exampleUrl).html}</a>`;
    parts.push(example);
  }
  const setup = list(content.preFilming.map(inline));
  parts.push(
    heading(briefV3OverviewTitle, 2),
    list([
      labeled("Product", content.overview.product),
      labeled("Concept", content.overview.concept),
      labeled("Angle", `${content.overview.angle.name}: ${content.overview.angle.reason}`),
      { html: `<strong>Pre-Filming Setup:</strong>${setup.html}`, text: `Pre-Filming Setup:\n${setup.text}` },
      labeled("Deliverables", briefDeliverables(content)),
    ]),
    heading(briefScriptTitle(content), 2),
    paragraph(briefV3Guidance),
  );
  const columns = [beatColumnTitles[0], beatColumnTitles[1], briefV3TalkingTitle];
  const cellStyle =
    "border:1px solid #777;padding:10px;vertical-align:top;text-align:left;white-space:normal;overflow-wrap:anywhere";
  const rows = content.beats.map((beat, index) => {
    const title = briefV3BeatTitle(beat, index);
    const actions = list(beat.visualActions.map(inline));
    const points = list([
      ...(index === 0 ? content.hookOptions.map((hook, i) => inline(`Option ${i + 1}: "${hook.line}"`)) : []),
      ...beat.talkingPoints.map((point) => inline(point.segments.map(briefSegmentText).join(" "))),
      ...beat.rules.map(inline),
    ]);
    return {
      html: `<tr><th scope="row" style="${cellStyle};width:24%">${escapeHtml(title)}${paragraph(beat.label).html}</th><td style="${cellStyle}">${actions.html}</td><td style="${cellStyle}">${points.html}</td></tr>`,
      text: `${title} — ${beat.label}\n${columns[1]}\n${actions.text}\n${columns[2]}\n${points.text}`,
    };
  });
  parts.push({
    html: `<table border="1" cellpadding="10" cellspacing="0" style="width:100%;border-collapse:collapse;table-layout:fixed"><thead><tr>${columns.map((title) => `<th scope="col" style="${cellStyle};background-color:#edf3ef">${escapeHtml(title)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => row.html).join("")}</tbody></table>`,
    text: rows.map((row) => row.text).join("\n\n"),
  });
  return parts;
}

export function serializeBrief(
  content: BriefContent,
  guide: FilmingGuide,
  imageUrl: string | null = null,
  imageDataUrl: string | null = null,
  // The loader supplies the checked source link to both the page and this copy.
  exampleUrl: string | null = null,
): CopiedBrief {
  let parts: CopiedBrief[];
  switch (content.schemaVersion) {
    case 1:
    case 2:
      parts = legacyParts(content);
      break;
    case 3:
      parts = v3Parts(content, exampleUrl);
      break;
    default:
      throw content satisfies never;
  }
  parts.push(heading(briefFilmingGuideTitle(content.schemaVersion, guide.title), 2));
  guide.sections.forEach((section, index) => {
    parts.push(heading(`${index + 1}. ${section.title}`, 3));
    if (section.introduction) parts.push(paragraph(section.introduction));
    if (section.items.length) parts.push(list(section.items.map((item) => labeled(item.title, item.detail))));
  });
  const source = publicUrl(imageUrl);
  const embedded =
    imageDataUrl && /^data:image\/(?:jpeg|png|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/u.test(imageDataUrl)
      ? imageDataUrl
      : null;
  if (source) {
    parts.push({
      html: `<p style="margin:12px 0"><img src="${escapeHtml(embedded ?? source)}" alt="${escapeHtml(guide.image.alt)}" width="${guide.image.width}" height="${guide.image.height}" style="display:block;max-width:100%;height:auto" /></p>`,
      text: `${guide.image.alt}\n${source}`,
    });
  }
  return {
    html: `<div style="font-family:Arial,sans-serif;font-size:11pt;line-height:1.5;color:#202b2c">${parts.map((part) => part.html).join("")}</div>`,
    text: parts.map((part) => part.text).join("\n\n"),
  };
}
