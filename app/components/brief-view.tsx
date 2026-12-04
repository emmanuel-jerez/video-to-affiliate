import type { ReactNode } from "react";
import { Link } from "react-router";
import type { AnalysisVersion, BriefVersion, ProductVersion } from "../domain/records";
import { CreativeBreakdown } from "./creative-breakdown";
import { BriefDocument } from "./brief-document";
import { BriefCopyButton } from "./brief-copy-button";
import { OriginLabel, SampleNotice } from "./provenance";

export function BriefView({
  version,
  analysis,
  product,
  children,
  exampleUrl = null,
}: {
  version: BriefVersion;
  analysis: AnalysisVersion;
  product: ProductVersion;
  children?: ReactNode;
  exampleUrl?: string | null;
}) {
  const content = version.content;
  return (
    <>
      <BriefDocument content={content} analysis={analysis.content} exampleUrl={exampleUrl} />
      <BriefCopyButton key={version.id} content={content} exampleUrl={exampleUrl} />
      {children}
      {version.origin === "ai" && (
        <aside className="sample-notice">
          AI brief — check product facts, claims, shots and suggested lines before sharing with creators.
        </aside>
      )}
      {content.reviewNotes && content.reviewNotes.length > 0 && (
        <aside>
          <h2>Review notes</h2>
          <ul>
            {content.reviewNotes.map((note, index) => (
              <li key={index}>{note}</li>
            ))}
          </ul>
        </aside>
      )}
      <section>
        <h2>Reference creative this brief follows</h2>
        <CreativeBreakdown content={analysis.content} reference />
      </section>
      <SampleNotice origin={version.origin}>
        <p>
          Analysis: <OriginLabel origin={analysis.origin} />. Product: <OriginLabel origin={product.origin} />.
        </p>
      </SampleNotice>
      <section>
        <h2>Provenance</h2>
        <p>
          Brief v{version.version} · <OriginLabel origin={version.origin} /> · {version.id}
        </p>
        <p>
          Analysis v{analysis.version} · <OriginLabel origin={analysis.origin} /> · {analysis.id}
        </p>
        <SampleNotice origin={analysis.origin} />
        <p>
          <Link to={`/products/${product.productId}`}>Product</Link> v{product.version} ·{" "}
          <OriginLabel origin={product.origin} /> · {product.id}
        </p>
        <SampleNotice origin={product.origin} />
        <p>This brief uses the saved versions above, including when a newer product version exists.</p>
      </section>
    </>
  );
}
