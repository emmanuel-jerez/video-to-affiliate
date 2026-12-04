import { expect, it } from "vitest";
import { formText } from "../app/domain/form";

it.each([
  { name: "text", value: "  Keep this text\n", expected: "  Keep this text\n" },
  { name: "empty text", value: "", expected: "" },
  { name: "missing field", value: undefined, expected: "" },
  { name: "file", value: new File(["Text"], "text.txt", { type: "text/plain" }), expected: "" },
])("reads $name as form text", ({ value, expected }) => {
  const form = new FormData();
  if (value !== undefined) form.set("field", value);
  expect(formText(form, "field")).toBe(expected);
});
