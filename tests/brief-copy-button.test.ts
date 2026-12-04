import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { BriefCopyButton } from "../app/components/brief-copy-button";
import { parseVersionContent } from "../app/domain/contracts";
import { briefFixture, briefV1Fixture } from "./domain-fixtures";

it("replaces the copy control on a legacy brief with instructions to upgrade it", () => {
  const content = parseVersionContent("brief", 1, briefV1Fixture);
  const html = renderToStaticMarkup(createElement(BriefCopyButton, { content }));
  expect(html).not.toContain("<button");
  expect(html).toContain("predates the new layout");
  expect(html).toContain("generate it again with AI");
  expect(html).toContain("edit it and save in the new layout before copying");
});

it("offers copying for a brief saved in the new layout", () => {
  const content = parseVersionContent("brief", 2, briefFixture);
  const html = renderToStaticMarkup(createElement(BriefCopyButton, { content }));
  expect(html).toContain("Copy for Google Docs</button>");
  expect(html).not.toContain("predates the new layout");
});
