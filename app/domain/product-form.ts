import { productProfileSchema } from "./contracts";
import { formText } from "./form";
import { STORABLE_TEXT_MESSAGE } from "./storable";
import { productFields, productFormValues, type ProductFormErrors } from "./product-form-values";

const lines = (value: string) =>
  value
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
const optional = (value: string) => value.trim() || undefined;

export function parseProductForm(form: FormData, imageRefs: string[] = []) {
  const values = productFormValues();
  for (const { name } of productFields) values[name] = formText(form, name);
  const parsed = productProfileSchema.safeParse({
    ...values,
    name: values.name.trim(),
    brand: values.brand.trim(),
    category: values.category.trim(),
    description: values.description.trim(),
    audience: values.audience.trim(),
    productUrl: optional(values.productUrl),
    imageRefs,
    useCases: lines(values.useCases),
    features: lines(values.features),
    mustSay: lines(values.mustSay),
    mustAvoid: lines(values.mustAvoid),
    briefAngles: lines(values.briefAngles).map((line) => {
      const separator = line.indexOf("|");
      return {
        name: (separator < 0 ? line : line.slice(0, separator)).trim(),
        description: separator < 0 ? "" : line.slice(separator + 1).trim(),
      };
    }),
    claims: lines(values.claims).map((line, index) => {
      const separator = line.indexOf("|");
      const text = (separator < 0 ? line : line.slice(0, separator)).trim();
      const source = separator < 0 ? undefined : optional(line.slice(separator + 1));
      return { id: `claim-${index + 1}`, text, ...(source ? { source } : {}) };
    }),
    offer: optional(values.offer),
    price: optional(values.price),
    callToAction: optional(values.callToAction),
    tone: optional(values.tone),
  });
  if (parsed.success) return { success: true as const, content: parsed.data, values };
  const errors: ProductFormErrors = {};
  for (const issue of parsed.error.issues) {
    const field = productFields.find(({ name }) => name === issue.path[0]);
    if (field && errors[field.name] !== STORABLE_TEXT_MESSAGE)
      errors[field.name] =
        issue.message === STORABLE_TEXT_MESSAGE
          ? STORABLE_TEXT_MESSAGE
          : field.name === "productUrl"
            ? "Enter a valid URL."
            : `Enter a valid ${field.label.toLowerCase()}.`;
  }
  return { success: false as const, values, errors };
}
