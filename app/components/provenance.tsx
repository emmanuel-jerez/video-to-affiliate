import type { ReactNode } from "react";
import type { productVersionOrigins, versionOrigins } from "../db/values";

type Origin = (typeof productVersionOrigins)[number] | (typeof versionOrigins)[number];

export function originLabel(origin: Origin): string {
  switch (origin) {
    case "fixture":
      return "Sample data";
    case "user":
      return "User-entered";
    case "user_edit":
      return "User-edited";
    case "ai":
      return "AI output";
    default:
      throw new Error(`Unsupported origin: ${origin satisfies never}`);
  }
}

export function SampleNotice({ origin, children }: { origin: Origin; children?: ReactNode }) {
  return origin === "fixture" ? (
    <aside className="sample-notice">
      <strong>Sample data — hand-written for development, not AI output</strong>
      {children}
    </aside>
  ) : null;
}

export function SampleBadge({ origin }: { origin: Origin }) {
  return origin === "fixture" ? <span className="sample-badge">Sample</span> : null;
}

export function OriginLabel({ origin }: { origin: Origin }) {
  return <span>{originLabel(origin)}</span>;
}

export const seconds = (milliseconds: number) => `${milliseconds / 1000}s`;
