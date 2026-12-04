import { Form, Link, useNavigation } from "react-router";
import { BriefView } from "../components/brief-view";
import { briefGenerationFields } from "../domain/brief-form-values";
import { originLabel } from "../components/provenance";
import type { Route } from "./+types/brief";
export { loader, action } from "../http/brief.server";

export default function Brief({ loaderData, actionData }: Route.ComponentProps) {
  const busy = useNavigation().state !== "idle";
  const { head, version, history, isHistorical, hasBefore } = loaderData;
  const path = `/briefs/${head.id}`;
  const selectedQuery = `version=${version.version}`;
  return (
    <main>
      <Link to="/briefs">← Briefs</Link>
      <BriefView {...loaderData}>
        {!isHistorical && (
          <>
            <p>
              <Link to={`${path}/edit`}>Edit brief</Link>
            </p>
            {actionData?.error && (
              <p role="alert">
                {actionData.error} {actionData.reload && <Link to={path}>Reload current brief</Link>}
              </p>
            )}
            <Form method="post" action={path}>
              <input type="hidden" name="expectedCurrentVersionId" value={version.id} />
              <div className="field">
                <label htmlFor="offer">Offer / discount (optional, exact wording)</label>
                <textarea
                  id="offer"
                  name="offer"
                  rows={2}
                  defaultValue={briefGenerationFields(version.content).offer}
                />
              </div>
              <label>
                <input
                  type="checkbox"
                  name="allowOnScreenText"
                  defaultChecked={version.options.allowOnScreenText ?? false}
                />{" "}
                Allow on-screen text suggestions
              </label>
              <button name="intent" value="regenerate" disabled={busy}>
                Generate again with AI
              </button>
              <p>Adds a new version using current product facts and keeps earlier versions in history.</p>
            </Form>
          </>
        )}
        <section aria-labelledby="versions-heading">
          <h2 id="versions-heading">Versions</h2>
          <ol>
            {history.items.map((item) => (
              <li key={item.id}>
                <Link to={`${path}?version=${item.version}`} aria-current={item.id === version.id ? "page" : undefined}>
                  Version {item.version}
                </Link>
                {" · "}
                {originLabel(item.origin)}
                {" · "}
                <time dateTime={item.createdAt}>{item.createdAt}</time>
              </li>
            ))}
          </ol>
          {history.older && <Link to={`${path}?${selectedQuery}&before=${history.older}`}>Show older versions</Link>}
          {hasBefore && (
            <p>
              <Link to={`${path}?${selectedQuery}`}>Back to newest versions</Link>
            </p>
          )}
        </section>
        {isHistorical && (
          <aside role="status">
            Viewing version {version.version}. This is not the current version.{" "}
            <Link to={path}>View current brief</Link>
          </aside>
        )}
      </BriefView>
    </main>
  );
}
