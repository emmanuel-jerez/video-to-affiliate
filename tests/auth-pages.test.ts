import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@clerk/react-router", () => ({ SignIn: vi.fn(() => null), SignUp: vi.fn(() => null) }));

import { SignIn, SignUp } from "@clerk/react-router";
import SignInPage from "../app/routes/sign-in";
import SignUpPage from "../app/routes/sign-up";

beforeEach(() => vi.clearAllMocks());

it.each([
  ["", "/"],
  ["?redirect_url=%2Fprojects%3Fview%3Drecent", "/projects?view=recent"],
  ["?redirect_url=%2F%2Fevil.example", "/"],
  ["?redirect_url=https%3A%2F%2Fapp.example%2F", "/"],
  ["?redirect_url=%2F%5Cevil.example", "/"],
])("sets safe post-auth destinations for both auth pages with %s", (query, target) => {
  renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: [`/sign-in${query}`] }, createElement(SignInPage)),
  );
  expect(vi.mocked(SignIn).mock.calls[0]?.[0]).toMatchObject({
    path: "/sign-in",
    routing: "path",
    forceRedirectUrl: target,
    signUpForceRedirectUrl: target,
  });
  renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: [`/sign-up${query}`] }, createElement(SignUpPage)),
  );
  expect(vi.mocked(SignUp).mock.calls[0]?.[0]).toMatchObject({
    path: "/sign-up",
    routing: "path",
    forceRedirectUrl: target,
    signInForceRedirectUrl: target,
  });
});
