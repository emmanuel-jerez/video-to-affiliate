import type { ProductProfile, ProductProfileV1 } from "./contracts";

export const productFields = [
  { name: "name", label: "Product name", required: true },
  { name: "brand", label: "Brand", required: true },
  { name: "category", label: "Category", required: true },
  { name: "description", label: "Description", required: true },
  { name: "productUrl", label: "Product URL (source reference; not imported)", required: false },
  { name: "audience", label: "Audience", required: true },
  { name: "useCases", label: "Use cases", required: false },
  { name: "features", label: "Features", required: false },
  { name: "claims", label: "Confirmed claims (claim text | optional source)", required: false },
  { name: "briefAngles", label: "Brief angles (name | description)", required: false },
  { name: "offer", label: "Offer", required: false },
  { name: "price", label: "Price", required: false },
  { name: "callToAction", label: "Call to action", required: false },
  { name: "tone", label: "Tone", required: false },
  { name: "mustSay", label: "Must say", required: false },
  { name: "mustAvoid", label: "Must avoid", required: false },
] as const;
type Field = (typeof productFields)[number]["name"];
export type ProductFormValues = Record<Field, string>;
export type ProductFormErrors = Partial<Record<Field, string>>;

export function productFormValues(profile?: ProductProfile | ProductProfileV1): ProductFormValues {
  return {
    name: profile?.name ?? "",
    brand: profile?.brand ?? "",
    category: profile?.category ?? "",
    description: profile?.description ?? "",
    productUrl: profile?.productUrl ?? "",
    audience: profile?.audience ?? "",
    useCases: profile?.useCases.join("\n") ?? "",
    features: profile?.features.join("\n") ?? "",
    claims:
      profile?.claims.map((claim) => (claim.source ? `${claim.text} | ${claim.source}` : claim.text)).join("\n") ?? "",
    briefAngles:
      profile && "briefAngles" in profile
        ? profile.briefAngles.map((angle) => `${angle.name} | ${angle.description}`).join("\n")
        : "",
    offer: profile?.offer ?? "",
    price: profile?.price ?? "",
    callToAction: profile?.callToAction ?? "",
    tone: profile?.tone ?? "",
    mustSay: profile?.mustSay.join("\n") ?? "",
    mustAvoid: profile?.mustAvoid.join("\n") ?? "",
  };
}
