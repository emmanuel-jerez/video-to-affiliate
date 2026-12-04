import { index, layout, route, type RouteConfig } from "@react-router/dev/routes";

export default [
  layout("routes/app-layout.tsx", [
    index("routes/home.tsx"),
    route("ping", "routes/ping.tsx"),
    route("references", "routes/references.tsx"),
    route("references/:sourceVideoId/upload", "routes/reference-upload.ts"),
    route("jobs/:jobId", "routes/job.tsx"),
    route("references/:sourceVideoId", "routes/reference.tsx"),
    route("products", "routes/products.tsx"),
    route("products/new", "routes/product-new.tsx"),
    route("products/:productId", "routes/product.tsx"),
    route("briefs", "routes/briefs.tsx"),
    route("briefs/new", "routes/brief-new.tsx"),
    route("briefs/:briefId/edit", "routes/brief-edit.tsx"),
    route("briefs/:briefId", "routes/brief.tsx"),
  ]),
  layout("routes/auth-layout.tsx", [
    route("sign-in/*", "routes/sign-in.tsx"),
    route("sign-up/*", "routes/sign-up.tsx"),
  ]),
] satisfies RouteConfig;
