import type { AnalysisContent } from "../domain/contracts";
import { sceneRoleLabels } from "../domain/creative-values";
import { CreativeBreakdown } from "./creative-breakdown";
import type { AnalysisVersion } from "../domain/records";
import { OriginLabel, SampleNotice, seconds } from "./provenance";

export type SourceSceneContent = Omit<AnalysisContent["scenes"][number], "referenceFrameArtifactIds">;

export function SourceScene({ scene }: { scene: SourceSceneContent }) {
  return (
    <>
      <p>
        {seconds(scene.startMs)}–{seconds(scene.endMs)}
      </p>
      {scene.role && <p>Role: {sceneRoleLabels[scene.role]}</p>}
      {scene.uncertain && <p className="uncertain">Uncertain — review needed</p>}
      <dl>
        <dt>Spoken dialogue</dt>
        <dd>{scene.dialogue || "No speech recorded"}</dd>
        <dt>Visual description</dt>
        <dd>{scene.visualDescription || "Not recorded"}</dd>
        <dt>Framing</dt>
        <dd>{scene.framing || "Not recorded"}</dd>
        <dt>Action</dt>
        <dd>{scene.action || "Not recorded"}</dd>
        <dt>Editing notes</dt>
        <dd>{scene.editingNotes || "None recorded"}</dd>
        {scene.interpretation && (
          <>
            <dt>Interpretation (not an observation)</dt>
            <dd>{scene.interpretation}</dd>
          </>
        )}
        {scene.notes && (
          <>
            <dt>Review note</dt>
            <dd>{scene.notes}</dd>
          </>
        )}
      </dl>
    </>
  );
}

export function AnalysisView({ version }: { version: AnalysisVersion }) {
  return (
    <section>
      <SampleNotice origin={version.origin} />
      <p>
        Analysis v{version.version} · <OriginLabel origin={version.origin} /> · {seconds(version.content.durationMs)}
      </p>
      <section>
        <h2>Creative breakdown</h2>
        <CreativeBreakdown content={version.content} />
      </section>
      <h2>Transcript</h2>
      {version.content.transcript.length ? (
        version.content.transcript.map((segment, index) => (
          <p key={index}>
            <span className="muted">
              {seconds(segment.startMs)}–{seconds(segment.endMs)} {segment.speaker}
            </span>{" "}
            {segment.text}
          </p>
        ))
      ) : (
        <p>No transcript recorded.</p>
      )}
      <h2>Source scenes</h2>
      {version.content.scenes.map((scene, index) => (
        <article key={scene.id} id={`source-scene-${scene.id}`}>
          <h3>
            {index + 1}. {scene.id}
          </h3>
          <SourceScene scene={scene} />
        </article>
      ))}
      <h2>Review notes</h2>
      <ul>
        {version.content.reviewNotes.map((note, index) => (
          <li key={index}>{note}</li>
        ))}
      </ul>
    </section>
  );
}
