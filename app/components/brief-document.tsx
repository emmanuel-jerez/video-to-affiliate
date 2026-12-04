import type { AnalysisContent, BriefContent } from "../domain/contracts";
import { filmingGuide } from "./filming-guide";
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
  briefTimestamp,
  briefTitle,
  briefFilmingGuideTitle,
  briefLayoutPresentation,
} from "./brief-presentation";

function LegacyBriefDocument({
  content,
  analysis,
}: {
  content: Exclude<BriefContent, { schemaVersion: 3 }>;
  analysis: AnalysisContent;
}) {
  const overview = content.overview;
  return (
    <article className="brief-document">
      <h1>{briefTitle}</h1>
      <p className="brief-concept">{briefConceptTitle(content)}</p>
      {briefLayoutPresentation(content.schemaVersion).legacy && (
        <p className="muted">Created before the new brief layout</p>
      )}
      <section>
        <h2>{briefSectionTitles[0]}</h2>
        <ul>
          <li>
            <strong>Product:</strong> {overview.product}
          </li>
          <li>
            <strong>Visual Concept:</strong> {overview.visualConcept}
          </li>
          {overview.angle && (
            <li>
              <strong>Selected Angle:</strong> {overview.angle.name}: {overview.angle.reason}
            </li>
          )}
          {overview.format && (
            <li>
              <strong>Format:</strong> {overview.format}
            </li>
          )}
          <li>
            <strong>Target Audience:</strong> {overview.audience}
          </li>
          {overview.tone && (
            <li>
              <strong>Tone:</strong> {overview.tone}
            </li>
          )}
          <li>
            <strong>Core Hook Mechanic:</strong> {overview.hookMechanic}
            {content.hookOptions && content.hookOptions.length > 0 && (
              <ul>
                {content.hookOptions.map((hook, index) => (
                  <li key={index}>
                    {hook.angle}: {hook.line}
                  </li>
                ))}
              </ul>
            )}
          </li>
          {overview.keyRequirements?.map((item, index) => (
            <li key={index}>
              <strong>Key requirement:</strong> {item}
            </li>
          ))}
        </ul>
      </section>
      {content.preFilming !== null && (
        <section>
          <h2>{briefSectionTitles[1]}</h2>
          <ol>
            {content.preFilming.map((item, index) => (
              <li key={index}>
                <strong>{item.title}:</strong> {item.detail}
              </li>
            ))}
          </ol>
        </section>
      )}
      <section>
        <h2>{briefSectionTitles[2]}</h2>
        <div className="brief-table-scroll" role="region" aria-label="Scene-by-scene execution guide" tabIndex={0}>
          <table className="brief-table">
            <thead>
              <tr>
                {beatColumnTitles.map((title) => (
                  <th scope="col" key={title}>
                    {title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {content.beats.map((beat, index) => {
                return (
                  <tr key={beat.id}>
                    <th scope="row">
                      {briefBeatTitle(beat, index)}
                      <p>{beat.label}</p>
                      <details>
                        <summary>Original reference</summary>
                        {beat.sourceSceneIds.map((id) => {
                          const scene = analysis.scenes.find((source) => source.id === id);
                          return scene ? (
                            <div key={id} className="brief-source-scene">
                              <p>
                                {briefTimestamp(scene.startMs)} - {briefTimestamp(scene.endMs)}
                              </p>
                              <p>
                                <strong>Spoken dialogue:</strong> {scene.dialogue || "No speech recorded"}
                              </p>
                              <p>
                                <strong>Visual description:</strong> {scene.visualDescription}
                              </p>
                              <p>
                                <strong>Framing:</strong> {scene.framing}
                              </p>
                              <p>
                                <strong>Action:</strong> {scene.action}
                              </p>
                            </div>
                          ) : (
                            <p key={id}>Source scene unavailable: {id}</p>
                          );
                        })}
                      </details>
                    </th>
                    <td>
                      <ul>
                        {beat.visualActions.map((action, actionIndex) => (
                          <li key={actionIndex}>{action}</li>
                        ))}
                      </ul>
                    </td>
                    <td>
                      <ul>
                        {beat.talkingPoints.map((point, pointIndex) => (
                          <li key={pointIndex}>
                            {point.point}
                            {point.suggestedLine && (
                              <p>Example line (optional, in your own words): "{point.suggestedLine}"</p>
                            )}
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <h3>Call to action</h3>
        <p>{content.callToAction}</p>
      </section>
      {content.nonNegotiables !== null && (
        <section>
          <h2>{briefSectionTitles[3]}</h2>
          <ol>
            {content.nonNegotiables.map((item, index) => (
              <li key={index}>
                <strong>{briefRuleLabel(item.rule)}:</strong> {item.reason}
              </li>
            ))}
          </ol>
        </section>
      )}
      <FilmingGuideSection schemaVersion={content.schemaVersion} />
    </article>
  );
}

function FilmingGuideSection({ schemaVersion }: { schemaVersion: BriefContent["schemaVersion"] }) {
  return (
    <section>
      <h2>{briefFilmingGuideTitle(schemaVersion, filmingGuide.title)}</h2>
      {filmingGuide.sections.map((section, index) => (
        <div key={section.title}>
          <h3>
            {index + 1}. {section.title}
          </h3>
          {section.introduction && <p>{section.introduction}</p>}
          {section.items.length > 0 && (
            <ul>
              {section.items.map((item) => (
                <li key={item.title}>
                  <strong>{item.title}:</strong> {item.detail}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      <img
        className="brief-safe-zone"
        src={filmingGuide.image.path}
        alt={filmingGuide.image.alt}
        width={filmingGuide.image.width}
        height={filmingGuide.image.height}
        loading="lazy"
      />
    </section>
  );
}

export function BriefDocument({
  content,
  analysis,
  exampleUrl = null,
}: {
  content: BriefContent;
  analysis: AnalysisContent;
  exampleUrl?: string | null;
}) {
  switch (content.schemaVersion) {
    case 1:
    case 2:
      return <LegacyBriefDocument content={content} analysis={analysis} />;
    case 3:
      return (
        <article className="brief-document">
          <h1>{briefV3Title}</h1>
          <p className="brief-concept">{briefConceptTitle(content)}</p>
          {exampleUrl && (
            <p>
              EXAMPLE LINK: <a href={exampleUrl}>{exampleUrl}</a>
            </p>
          )}
          <section>
            <h2>{briefV3OverviewTitle}</h2>
            <ul>
              <li>
                <strong>Product:</strong> {content.overview.product}
              </li>
              <li>
                <strong>Concept:</strong> {content.overview.concept}
              </li>
              <li>
                <strong>Angle:</strong> {content.overview.angle.name}: {content.overview.angle.reason}
              </li>
              <li>
                <strong>Pre-Filming Setup:</strong>
                <ul>
                  {content.preFilming.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>
              </li>
              <li>
                <strong>Deliverables:</strong> {briefDeliverables(content)}
              </li>
            </ul>
          </section>
          <section>
            <h2>{briefScriptTitle(content)}</h2>
            <p>{briefV3Guidance}</p>
            <div className="brief-table-scroll" role="region" aria-label="Script option" tabIndex={0}>
              <table className="brief-table">
                <thead>
                  <tr>
                    {[beatColumnTitles[0], beatColumnTitles[1], briefV3TalkingTitle].map((title) => (
                      <th scope="col" key={title}>
                        {title}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {content.beats.map((beat, index) => (
                    <tr key={beat.id}>
                      <th scope="row">
                        {briefV3BeatTitle(beat, index)}
                        <p>{beat.label}</p>
                        <details>
                          <summary>Original reference</summary>
                          {beat.sourceSceneIds.map((id) => {
                            const scene = analysis.scenes.find((source) => source.id === id);
                            return scene ? (
                              <div key={id} className="brief-source-scene">
                                <p>
                                  {briefTimestamp(scene.startMs)} - {briefTimestamp(scene.endMs)}
                                </p>
                                <p>
                                  <strong>Spoken dialogue:</strong> {scene.dialogue || "No speech recorded"}
                                </p>
                                <p>
                                  <strong>Visual description:</strong> {scene.visualDescription}
                                </p>
                                <p>
                                  <strong>Framing:</strong> {scene.framing}
                                </p>
                                <p>
                                  <strong>Action:</strong> {scene.action}
                                </p>
                              </div>
                            ) : (
                              <p key={id}>Source scene unavailable: {id}</p>
                            );
                          })}
                        </details>
                      </th>
                      <td>
                        <ul>
                          {beat.visualActions.map((action, i) => (
                            <li key={i}>{action}</li>
                          ))}
                        </ul>
                      </td>
                      <td>
                        <ul>
                          {index === 0 &&
                            content.hookOptions.map((hook, i) => (
                              <li key={`hook-${i}`}>
                                Option {i + 1}: "{hook.line}"
                              </li>
                            ))}
                          {beat.talkingPoints.map((point, i) => (
                            <li key={`point-${i}`}>{point.segments.map(briefSegmentText).join(" ")}</li>
                          ))}
                          {beat.rules.map((rule, i) => (
                            <li key={`rule-${i}`}>{rule}</li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <FilmingGuideSection schemaVersion={content.schemaVersion} />
        </article>
      );
    default:
      throw content satisfies never;
  }
}
