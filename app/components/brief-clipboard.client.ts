import type { BriefContent } from "../domain/contracts";
import { serializeBrief, type CopiedBrief } from "./brief-copy";
import type { FilmingGuide } from "./filming-guide";

export async function prepareBriefClipboard(
  content: BriefContent,
  guide: FilmingGuide,
  imageUrl: string,
  exampleUrl: string | null = null,
): Promise<CopiedBrief> {
  let imageDataUrl: string | null = null;
  try {
    const response = await fetch(imageUrl, { credentials: "same-origin" });
    if (!response.ok) throw new Error("Image fetch failed");
    const image = await response.blob();
    if (!/^image\/(?:jpeg|png|gif|webp)$/u.test(image.type)) throw new Error("Unexpected image type");
    const bytes = new Uint8Array(await image.arrayBuffer());
    imageDataUrl = `data:${image.type};base64,${btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))}`;
  } catch {
    // Keep the original URL when fetching or encoding the image is unavailable.
  }
  return serializeBrief(content, guide, imageUrl, imageDataUrl, exampleUrl);
}

export async function writeBriefClipboard(document: CopiedBrief | Promise<CopiedBrief>): Promise<boolean> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") return false;
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/html": Promise.resolve(document).then((value) => new Blob([value.html], { type: "text/html" })),
        "text/plain": Promise.resolve(document).then((value) => new Blob([value.text], { type: "text/plain" })),
      }),
    ]);
    return true;
  } catch {
    return false;
  }
}

export function selectBriefDocument(target: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection) return false;
  target.focus({ preventScroll: true });
  const range = document.createRange();
  range.selectNodeContents(target);
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
}
