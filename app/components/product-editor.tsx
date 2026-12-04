import { Form, useNavigation } from "react-router";
import { productFields, type ProductFormErrors, type ProductFormValues } from "../domain/product-form-values";
import type { ProductVersion } from "../domain/records";
import { OriginLabel, SampleNotice } from "./provenance";

export function ProductEditor({
  values,
  errors = {},
  version,
  error,
}: {
  values: ProductFormValues;
  errors?: ProductFormErrors;
  version?: ProductVersion;
  error?: string;
}) {
  const navigation = useNavigation();
  return (
    <>
      {version && (
        <>
          <SampleNotice origin={version.origin} />
          <p>
            Version {version.version} · <OriginLabel origin={version.origin} />
          </p>
        </>
      )}
      <p>
        Enter one item per line for use cases, features, claims, brief angles, must say, and must avoid. Product URLs
        are source references and have not been imported. Enter each brief angle as name | description.
      </p>
      <Form method="post" className="profile-form" key={version?.id ?? "new"}>
        {version && <input type="hidden" name="expectedCurrentVersionId" value={version.id} />}
        {error && <p role="alert">{error}</p>}
        {productFields.map((field) => (
          <div className="field" key={field.name}>
            <label htmlFor={field.name}>
              {field.label}
              {field.required ? " *" : ""}
            </label>
            <textarea
              id={field.name}
              name={field.name}
              rows={
                ["description", "useCases", "features", "claims", "briefAngles", "mustSay", "mustAvoid"].includes(
                  field.name,
                )
                  ? 3
                  : 1
              }
              required={field.required}
              defaultValue={values[field.name]}
              aria-invalid={Boolean(errors[field.name])}
              aria-describedby={errors[field.name] ? `${field.name}-error` : undefined}
            />
            {errors[field.name] && (
              <p className="field-error" id={`${field.name}-error`}>
                {errors[field.name]}
              </p>
            )}
          </div>
        ))}
        <p>Product images are preserved on save. Image uploads arrive later.</p>
        <button type="submit" disabled={navigation.state === "submitting"}>
          {navigation.state === "submitting" ? "Saving…" : version ? "Save new version" : "Save product"}
        </button>
      </Form>
    </>
  );
}
