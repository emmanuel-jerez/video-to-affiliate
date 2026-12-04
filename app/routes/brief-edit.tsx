import { Link } from "react-router";
import { BriefEditor } from "../components/brief-editor";
import { briefFormValues } from "../domain/brief-form-values";
import { briefLayoutPresentation } from "../components/brief-presentation";
import type { Route } from "./+types/brief-edit";
export { loader, action } from "../http/brief-edit.server";

export default function BriefEdit({
  loaderData: { head, version, analysis, product },
  actionData,
}: Route.ComponentProps) {
  const editing = actionData?.editing ?? {
    version: version.version,
    schemaVersion: version.content.schemaVersion,
    scenes: analysis.content.scenes,
    claims: product.claims,
  };
  const { editorNotice } = briefLayoutPresentation(editing.schemaVersion);
  return (
    <main>
      <Link to={`/briefs/${head.id}`}>← Brief</Link>
      <h1>Edit brief</h1>
      <p>Editing version {editing.version}. Saving creates a new version.</p>
      {editorNotice && <p role="status">{editorNotice}</p>}
      {actionData?.error && (
        <p role="alert">
          {actionData.error} <a href={`/briefs/${head.id}/edit`}>Reload current brief</a>
        </p>
      )}
      <BriefEditor
        key={actionData?.revision ?? version.id}
        values={actionData?.values ?? briefFormValues(version.content)}
        errors={actionData?.errors ?? {}}
        expectedCurrentVersionId={actionData?.expectedCurrentVersionId ?? version.id}
        scenes={editing.scenes}
        claims={editing.claims}
      />
    </main>
  );
}
