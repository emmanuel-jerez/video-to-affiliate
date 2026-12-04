import { expect, it } from "vitest";
import { briefOptionsDigest } from "../app/domain/brief-generation-options";
import type { BriefGenerationOptions } from "../app/domain/contracts";

it.each([
  { adCode: "AD-1" },
  { creatorType: "Retainer" },
  { offer: "67% off" },
  { allowOnScreenText: true },
  { tone: "Warm" },
  { targetDurationMs: 5000 },
] satisfies Partial<BriefGenerationOptions>[])("distinguishes generation option changes: %j", (change) => {
  expect(briefOptionsDigest({ closeness: "close", ...change })).not.toBe(briefOptionsDigest({ closeness: "close" }));
});

it("canonicalizes property order and omitted defaults while preserving text exactly", () => {
  const a: BriefGenerationOptions = { closeness: "close", offer: "67% off", tone: "Warm", targetDurationMs: 5000 };
  const b: BriefGenerationOptions = {
    targetDurationMs: 5000,
    tone: "Warm",
    offer: "67% off",
    adCode: "",
    creatorType: "",
    allowOnScreenText: false,
    closeness: "close",
  };
  expect(briefOptionsDigest(a)).toBe(briefOptionsDigest(b));
  expect(briefOptionsDigest({ ...a, offer: "67% off\n" })).not.toBe(briefOptionsDigest(a));
});

it("keeps the canonical default key stable, including closeness and optional field defaults", () => {
  expect(briefOptionsDigest({ closeness: "close" })).toBe(
    "d2ce0b8e40736b226dd5c081aeb473b4d1800f3f903ece6b964a7fc7da880e0c",
  );
});
