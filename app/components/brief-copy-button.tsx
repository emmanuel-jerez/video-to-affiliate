import { useRef, useState } from "react";
import type { BriefContent } from "../domain/contracts";
import { prepareBriefClipboard, writeBriefClipboard, selectBriefDocument } from "./brief-clipboard.client";
import { filmingGuide } from "./filming-guide";
import { briefLayoutPresentation } from "./brief-presentation";

export function BriefCopyButton({ content, exampleUrl = null }: { content: BriefContent; exampleUrl?: string | null }) {
  const [status, setStatus] = useState("");
  const [copying, setCopying] = useState(false);
  const selectionTarget = useRef<HTMLDivElement>(null);

  async function copy() {
    setCopying(true);
    setStatus("");
    const document = prepareBriefClipboard(
      content,
      filmingGuide,
      new URL(filmingGuide.image.path, window.location.origin).href,
      exampleUrl,
    );
    const copied = await writeBriefClipboard(document);
    const target = selectionTarget.current;
    if (copied) {
      if (target) {
        target.hidden = true;
        target.replaceChildren();
      }
      setStatus("Copied");
    } else if (target) {
      // This HTML is escaped by the serializer and contains only the creator document.
      target.innerHTML = (await document).html;
      target.hidden = false;
      setStatus(
        selectBriefDocument(target)
          ? "Couldn't copy automatically. Document selected below. Press Ctrl+C (⌘C on Mac), then paste into Google Docs."
          : "Couldn't copy automatically. Select the document below and copy it, then paste into Google Docs.",
      );
    } else {
      setStatus("Couldn't copy. Please try again.");
    }
    setCopying(false);
  }

  if (briefLayoutPresentation(content.schemaVersion).legacy)
    return (
      <p className="muted">
        This brief predates the new layout; generate it again with AI or edit it and save in the new layout before
        copying.
      </p>
    );

  return (
    <div className="brief-copy-controls">
      <div className="actions">
        <button type="button" onClick={copy} disabled={copying}>
          {copying ? "Copying…" : "Copy for Google Docs"}
        </button>
        <span role="status" aria-live="polite">
          {status}
        </span>
      </div>
      <div
        ref={selectionTarget}
        className="brief-copy-selection"
        tabIndex={-1}
        aria-label="Brief document to copy"
        hidden
      />
    </div>
  );
}
