import type { AnalysisContent } from "../domain/contracts";
import { hookTypeLabels, productionStyleLabels, sceneRoleLabels, videoFormatLabels } from "../domain/creative-values";

export function CreativeBreakdown({ content, reference = false }: { content: AnalysisContent; reference?: boolean }) {
  const creative = content.creative;
  if (!creative) return <p>Recorded before the creative breakdown existed.</p>;
  return (
    <>
      <h3>Hook</h3>
      <dl>
        <dt>Primary type</dt>
        <dd>{hookTypeLabels[creative.hook.type]}</dd>
        {creative.hook.secondaryTypes.length > 0 && (
          <>
            <dt>Secondary types</dt>
            <dd>{creative.hook.secondaryTypes.map((type) => hookTypeLabels[type]).join(" · ")}</dd>
          </>
        )}
        <dt>Hook line</dt>
        <dd>{creative.hook.line || "Visual hook — no spoken line"}</dd>
        <dt>Observation</dt>
        <dd>{creative.hook.observation}</dd>
      </dl>
      <h3>Format</h3>
      <dl>
        <dt>Story type</dt>
        <dd>{videoFormatLabels[creative.format.type]}</dd>
        <dt>Production style</dt>
        <dd>{productionStyleLabels[creative.format.style]}</dd>
        <dt>Observation</dt>
        <dd>{creative.format.observation}</dd>
      </dl>
      <h3>Structure</h3>
      <p>{content.scenes.map((scene) => (scene.role ? sceneRoleLabels[scene.role] : "Unclassified")).join(" → ")}</p>
      <h3>Why it likely works</h3>
      <p className="muted">{reference ? "Reference interpretation, not measured" : "Interpretation, not measured"}</p>
      <ul>
        {creative.whyItWorks.map((item, index) => (
          <li key={index}>
            <p>{item.reason}</p>
            <p>
              {item.sceneIds.length
                ? item.sceneIds.map((id, index) => {
                    const sceneIndex = content.scenes.findIndex((scene) => scene.id === id);
                    const label = sceneIndex >= 0 ? `Scene ${sceneIndex + 1} · ${id}` : id;
                    return (
                      <span key={index}>
                        {index > 0 && " · "}
                        {reference || sceneIndex < 0 ? (
                          label
                        ) : (
                          <a href={`#${encodeURIComponent(`source-scene-${id}`)}`}>{label}</a>
                        )}
                      </span>
                    );
                  })
                : "whole video"}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}
