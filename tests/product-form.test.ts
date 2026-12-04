import { expect, it } from "vitest";
import { parseProductForm } from "../app/domain/product-form";
import { productFormValues } from "../app/domain/product-form-values";
import { sampleProductV2 } from "../app/domain/fixtures";

function form(values: Record<string, string>) {
  const result = new FormData();
  for (const [name, value] of Object.entries(values)) result.set(name, value);
  return result;
}
const fields = {
  name: "Pouch",
  brand: "Travel",
  category: "Bags",
  description: "A travel pouch",
  audience: "Travelers",
};

it("round-trips the sample product, including the claims without a page source, unchanged through the editor", () => {
  const result = parseProductForm(form(productFormValues(sampleProductV2)), sampleProductV2.imageRefs);
  expect(result.success).toBe(true);
  if (!result.success) throw new Error("Expected valid sample product");
  expect(result.content).toEqual(sampleProductV2);
  expect(result.content.claims).toHaveLength(8);
  expect(result.content.claims.slice(6)).toEqual([
    {
      id: "claim-7",
      text: "Visibly smooths the look of the 11 lines between the brows",
      source: "Area approved by Kai Morgan on 2026-10-16; wording not yet reviewed; not on the product page",
    },
    {
      id: "claim-8",
      text: "Visibly tightens the look of hooded lids",
      source: "Area approved by Kai Morgan on 2026-10-16; wording not yet reviewed; not on the product page",
    },
  ]);
});

it("parses line fields and positionally identifies claims while preserving image references", () => {
  const result = parseProductForm(
    form({
      ...fields,
      briefAngles: " Routine | Daily use \n\n Travel | Pack lightly | anytime ",
      features: " Compartments\n\n Zipper \n",
      claims: "Separate compartments | Product label\n\nZipper\nStrong | Label | back",
      productUrl: "https://example.com/pouch",
    }),
    ["private/image"],
  );
  expect(result.success).toBe(true);
  if (!result.success) throw new Error("Expected valid product");
  expect(result.content).toMatchObject({
    briefAngles: [
      { name: "Routine", description: "Daily use" },
      { name: "Travel", description: "Pack lightly | anytime" },
    ],
    features: ["Compartments", "Zipper"],
    imageRefs: ["private/image"],
    claims: [
      { id: "claim-1", text: "Separate compartments", source: "Product label" },
      { id: "claim-2", text: "Zipper" },
      { id: "claim-3", text: "Strong", source: "Label | back" },
    ],
  });
  expect(result.content.callToAction).toBeUndefined();
});

it("returns field errors and submitted values for missing required text and invalid URLs", () => {
  const result = parseProductForm(form({ ...fields, name: "  ", productUrl: "not a URL" }));
  expect(result).toMatchObject({
    success: false,
    values: { name: "  ", productUrl: "not a URL", brand: "Travel" },
    errors: { name: expect.any(String), productUrl: expect.any(String) },
  });
});

it("returns an actionable name error for unsupported characters and preserves submitted values", () => {
  const result = parseProductForm(form({ ...fields, name: "Pouch\u0000name" }));
  expect(result).toMatchObject({
    success: false,
    values: { ...fields, name: "Pouch\u0000name" },
    errors: { name: "Remove unsupported characters" },
  });
});

it("prioritizes unsupported characters over URL and later nested claim issues", () => {
  const result = parseProductForm(
    form({
      ...fields,
      productUrl: "bad\u0000url",
      claims: "Bad\u0000claim | Label\n | Label",
    }),
  );
  expect(result).toMatchObject({
    success: false,
    errors: { productUrl: "Remove unsupported characters", claims: "Remove unsupported characters" },
  });
});

it.each(["Missing separator", "Name |", "| Description"])("rejects incomplete brief angles: %s", (briefAngles) => {
  expect(parseProductForm(form({ ...fields, briefAngles }))).toMatchObject({
    success: false,
    values: { briefAngles },
    errors: { briefAngles: expect.any(String) },
  });
});
it("prioritizes unsupported characters in brief angle errors and retains submitted lines", () => {
  const briefAngles = "Name | Bad\u0000text\nMissing description |";
  expect(parseProductForm(form({ ...fields, briefAngles }))).toMatchObject({
    success: false,
    values: { briefAngles },
    errors: { briefAngles: "Remove unsupported characters" },
  });
});
