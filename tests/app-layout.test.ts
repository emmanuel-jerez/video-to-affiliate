import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoutesStub, Outlet } from "react-router";
import { expect, it, vi } from "vitest";

vi.mock("@clerk/react-router", () => ({ UserButton: () => null }));

import AppLayout, { ErrorBoundary } from "../app/routes/app-layout";

it.each(["/products/organizer", "/products/organizer?view=details"])(
  "reloads the failing page from a pathless layout: %s",
  (location) => {
    const Routes = createRoutesStub([
      {
        id: "root",
        path: "/",
        Component: Outlet,
        children: [
          {
            id: "layout",
            Component: AppLayout,
            ErrorBoundary,
            children: [
              {
                id: "product",
                path: "products/:productId",
                Component: () => null,
              },
            ],
          },
        ],
      },
    ]);
    const html = renderToStaticMarkup(
      createElement(Routes, {
        initialEntries: [location],
        hydrationData: { errors: { layout: new Error("Could not load product") } },
      }),
    );
    expect(html.match(/<a[^>]*href="([^"]*)"[^>]*>Reload<\/a>/u)?.[1]).toBe(location);
  },
);
