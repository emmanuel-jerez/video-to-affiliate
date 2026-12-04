import { useState } from "react";
import { Form } from "react-router";
import type { ProductProfile } from "../domain/contracts";
import type { BriefBeatValues, BriefFormErrors, BriefFormValues } from "../domain/brief-form-values";
import { SourceScene, type SourceSceneContent } from "./analysis-view";
import { seconds } from "./provenance";

function FieldError({ name, errors, exact = false }: { name: string; errors: BriefFormErrors; exact?: boolean }) {
  const messages = Object.entries(errors)
    .filter(([path]) => path === name || (!exact && path.startsWith(`${name}.`)))
    .map(([, message]) => message);
  return messages.length ? (
    <p id={`${name}-error`} className="field-error">
      {[...new Set(messages)].join(" ")}
    </p>
  ) : null;
}

function Field({
  name,
  label,
  value,
  errors,
  multiline = true,
  decimal = false,
}: {
  name: string;
  label: string;
  value: string;
  errors: BriefFormErrors;
  multiline?: boolean;
  decimal?: boolean;
}) {
  const invalid = Object.keys(errors).some((path) => path === name || path.startsWith(`${name}.`));
  const props = {
    id: name,
    name,
    defaultValue: multiline ? value.replace(/\r\n?/gu, "\n") : value,
    "aria-invalid": invalid || undefined,
    "aria-describedby": invalid ? `${name}-error` : undefined,
  };
  return (
    <div>
      <label htmlFor={name}>{label}</label>
      {multiline ? (
        <textarea {...props} rows={3} />
      ) : (
        <input {...props} type="text" inputMode={decimal ? "decimal" : undefined} />
      )}
      <FieldError name={name} errors={errors} />
    </div>
  );
}

function ChangeButton({
  intent,
  children,
  disabled = false,
}: {
  intent: string;
  children: string;
  disabled?: boolean;
}) {
  return (
    <button type="submit" name="intent" value={intent} formNoValidate disabled={disabled}>
      {children}
    </button>
  );
}
function RowControls({
  collection,
  index,
  count,
  label,
  beatIndex,
}: {
  collection: string;
  index: number;
  count: number;
  label: string;
  beatIndex?: number;
}) {
  const target = beatIndex === undefined ? `${collection}:${index}` : `${collection}:${beatIndex}:${index}`;
  return (
    <div className="row-controls">
      <ChangeButton intent={`up:${target}`} disabled={index === 0}>{`Move ${label} up`}</ChangeButton>
      <ChangeButton intent={`down:${target}`} disabled={index === count - 1}>{`Move ${label} down`}</ChangeButton>
      <ChangeButton intent={`remove:${target}`}>{`Remove ${label}`}</ChangeButton>
    </div>
  );
}

function Choices({
  name,
  label,
  selected,
  options,
  errors,
  onChange,
}: {
  name: string;
  label: string;
  selected: string[];
  options: Array<{ id: string; label: string }>;
  errors: BriefFormErrors;
  onChange?: (selected: string[]) => void;
}) {
  const [choices] = useState(() => [
    ...selected.map((id) => options.find((option) => option.id === id) ?? { id, label: `Unavailable: ${id}` }),
    ...options.filter((option) => !selected.includes(option.id)),
  ]);
  const [checked, setChecked] = useState(() => choices.map((_, index) => index < selected.length));
  const invalid = Object.keys(errors).some((path) => path === name || path.startsWith(`${name}.`));
  return (
    <fieldset aria-invalid={invalid || undefined} aria-describedby={invalid ? `${name}-error` : undefined}>
      <legend>{label}</legend>
      {choices.map((option, index) => (
        <label key={index}>
          <input
            type="checkbox"
            name={`${name}.${index}`}
            value={option.id}
            checked={checked[index] ?? false}
            onChange={(event) => {
              const next = checked.map((value, position) => (position === index ? event.currentTarget.checked : value));
              setChecked(next);
              onChange?.(choices.filter((_, position) => next[position]).map((option) => option.id));
            }}
          />{" "}
          {option.label}
        </label>
      ))}
      {choices.length === 0 && <p>None recorded.</p>}
      <FieldError name={name} errors={errors} />
    </fieldset>
  );
}

function TextRows({
  name,
  label,
  collection,
  values,
  errors,
  beatIndex,
}: {
  name: string;
  label: string;
  collection: string;
  values: string[];
  errors: BriefFormErrors;
  beatIndex?: number;
}) {
  return (
    <fieldset>
      <legend>{label}s</legend>
      <FieldError name={name} errors={errors} exact />
      {values.map((value, index) => (
        <div key={index}>
          <Field name={`${name}.${index}`} label={`${label} ${index + 1}`} value={value} errors={errors} />
          <RowControls
            collection={collection}
            index={index}
            count={values.length}
            label={`${label.toLowerCase()} ${index + 1}`}
            {...(beatIndex === undefined ? {} : { beatIndex })}
          />
        </div>
      ))}
      <ChangeButton
        intent={`add:${collection}${beatIndex === undefined ? "" : `:${beatIndex}`}`}
      >{`Add ${label.toLowerCase()}`}</ChangeButton>
    </fieldset>
  );
}

function BeatEditor({
  beat,
  index,
  count,
  errors,
  scenes,
  claims,
}: {
  beat: BriefBeatValues;
  index: number;
  count: number;
  errors: BriefFormErrors;
  scenes: SourceSceneContent[];
  claims: ProductProfile["claims"];
}) {
  const prefix = `beats.${index}`;
  const [selected, setSelected] = useState(beat.sourceSceneIds);
  return (
    <fieldset>
      <legend>Beat {index + 1}</legend>
      <input type="hidden" name={`${prefix}.id`} value={beat.id} />
      <FieldError name={`${prefix}.id`} errors={errors} />
      <RowControls collection="beats" index={index} count={count} label={`beat ${index + 1}`} />
      <div className="beat-editor-columns">
        <div>
          <Field name={`${prefix}.label`} label="Beat label" value={beat.label} errors={errors} />
          <Field
            name={`${prefix}.startMs`}
            label="Start (seconds)"
            value={beat.startMs}
            errors={errors}
            multiline={false}
            decimal
          />
          <Field
            name={`${prefix}.endMs`}
            label="End (seconds)"
            value={beat.endMs}
            errors={errors}
            multiline={false}
            decimal
          />
          <Choices
            name={`${prefix}.sourceSceneIds`}
            label="Source reference scenes"
            selected={selected}
            onChange={setSelected}
            options={scenes.map((scene) => ({
              id: scene.id,
              label: `${scene.id} (${seconds(scene.startMs)}–${seconds(scene.endMs)})`,
            }))}
            errors={errors}
          />
          <TextRows
            name={`${prefix}.visualActions`}
            label="Visual action"
            collection="visualActions"
            beatIndex={index}
            values={beat.visualActions}
            errors={errors}
          />
          <fieldset>
            <legend>Talking points</legend>
            <FieldError name={`${prefix}.talkingPoints`} errors={errors} exact />
            {beat.talkingPoints.map((point, pointIndex) => (
              <fieldset key={pointIndex}>
                <legend>Talking point {pointIndex + 1}</legend>
                {point.segments.map((segment, segmentIndex) => {
                  const name = `${prefix}.talkingPoints.${pointIndex}.segments.${segmentIndex}`;
                  const target = `segments:${index}:${pointIndex}:${segmentIndex}`;
                  return (
                    <fieldset key={segmentIndex}>
                      <legend>Segment {segmentIndex + 1}</legend>
                      <label htmlFor={`${name}.kind`}>Kind</label>
                      <select id={`${name}.kind`} name={`${name}.kind`} defaultValue={segment.kind}>
                        <option value="line">Spoken line</option>
                        <option value="direction">Direction</option>
                        <option value="onScreenText">On-screen text</option>
                      </select>
                      <FieldError name={`${name}.kind`} errors={errors} />
                      <Field name={`${name}.text`} label="Text" value={segment.text} errors={errors} />
                      <ChangeButton intent={`up:${target}`} disabled={segmentIndex === 0}>
                        Move segment up
                      </ChangeButton>
                      <ChangeButton intent={`down:${target}`} disabled={segmentIndex === point.segments.length - 1}>
                        Move segment down
                      </ChangeButton>
                      <ChangeButton intent={`remove:${target}`}>Remove segment</ChangeButton>
                    </fieldset>
                  );
                })}
                <ChangeButton intent={`add:segments:${index}:${pointIndex}`}>Add segment</ChangeButton>
                <RowControls
                  collection="talkingPoints"
                  beatIndex={index}
                  index={pointIndex}
                  count={beat.talkingPoints.length}
                  label={`talking point ${pointIndex + 1}`}
                />
              </fieldset>
            ))}
            <ChangeButton intent={`add:talkingPoints:${index}`}>Add talking point</ChangeButton>
          </fieldset>
          <TextRows
            name={`${prefix}.rules`}
            label="Beat rule"
            collection="rules"
            beatIndex={index}
            values={beat.rules}
            errors={errors}
          />
          <Choices
            name={`${prefix}.supportingClaimIds`}
            label="Supporting product claims"
            selected={beat.supportingClaimIds}
            options={claims.map((claim) => ({
              id: claim.id,
              label: claim.source ? `${claim.text} (${claim.source})` : claim.text,
            }))}
            errors={errors}
          />
        </div>
        <aside aria-label={`Original reference for beat ${index + 1}`}>
          <h3>Original reference</h3>
          {selected.length === 0 && <p>Choose a source scene to compare it with this beat.</p>}
          {selected.map((id, selectedIndex) => {
            const scene = scenes.find((source) => source.id === id);
            return (
              <section key={selectedIndex}>
                <h4>{id}</h4>
                {scene ? <SourceScene scene={scene} /> : <p>Source scene unavailable.</p>}
              </section>
            );
          })}
          <ChangeButton intent="preview">Refresh reference previews</ChangeButton>
        </aside>
      </div>
    </fieldset>
  );
}

export function BriefEditor({
  values,
  errors,
  expectedCurrentVersionId,
  scenes,
  claims,
}: {
  values: BriefFormValues;
  errors: BriefFormErrors;
  expectedCurrentVersionId: string;
  scenes: SourceSceneContent[];
  claims: ProductProfile["claims"];
}) {
  const field = (name: string, label: string, value: string, multiline = true) => (
    <Field name={name} label={label} value={value} errors={errors} multiline={multiline} />
  );
  return (
    <Form method="post" className="brief-editor" noValidate>
      <input type="hidden" name="expectedCurrentVersionId" value={expectedCurrentVersionId} />
      <button type="submit" name="intent" value="save">
        Save as new version
      </button>
      {field("conceptName", "Concept name", values.conceptName)}
      {field("videoType", "Video type", values.videoType)}
      {field("scriptSummary", "Script summary", values.scriptSummary)}
      {field("adCode", "Ad code", values.adCode)}
      {field("creatorType", "Creator type", values.creatorType)}
      {field("offer", "Offer / discount", values.offer)}
      <fieldset>
        <legend>Campaign overview and setup instructions</legend>
        {field("overview.product", "Product", values.overview.product)}
        {field("overview.concept", "Concept", values.overview.concept)}
        {field("overview.angle.name", "Angle name", values.overview.angle.name)}
        {field("overview.angle.reason", "Angle reason", values.overview.angle.reason)}
      </fieldset>
      <fieldset>
        <legend>Hook options</legend>
        {values.hookOptions.map((hook, index) => (
          <fieldset key={index}>
            <legend>Hook option {index + 1}</legend>
            {field(`hookOptions.${index}.angle`, "Angle", hook.angle)}
            {field(`hookOptions.${index}.line`, "Line", hook.line)}
            <RowControls
              collection="hookOptions"
              index={index}
              count={values.hookOptions.length}
              label={`hook option ${index + 1}`}
            />
          </fieldset>
        ))}
        <ChangeButton intent="add:hookOptions">Add hook option</ChangeButton>
      </fieldset>
      <TextRows
        name="preFilming"
        label="Pre-filming item"
        collection="preFilming"
        values={values.preFilming}
        errors={errors}
      />
      <h2>Scene-by-scene beats</h2>
      <p>Use decimal seconds. Beats must be in time order, without overlaps, and within the reference duration.</p>
      <FieldError name="beats" errors={errors} exact />
      {values.beats.map((beat, index) => (
        <BeatEditor
          key={index}
          beat={beat}
          index={index}
          count={values.beats.length}
          errors={errors}
          scenes={scenes}
          claims={claims}
        />
      ))}
      <ChangeButton intent="add:beats">Add beat</ChangeButton>
      <fieldset>
        <legend>Review notes</legend>
        <p>Uncheck a note to clear it after review.</p>
        {values.reviewNotes.length === 0 && <p>No review notes.</p>}
        {values.reviewNotes.map((note, index) => (
          <label key={index}>
            <input type="checkbox" name={`reviewNotes.${index}`} value="keep" defaultChecked={note.keep} /> {note.text}
          </label>
        ))}
      </fieldset>
      <button type="submit" name="intent" value="save">
        Save as new version
      </button>
    </Form>
  );
}
