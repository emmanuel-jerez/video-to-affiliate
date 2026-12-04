import { mediaStoreLayer } from "./media-store.server";
import { videoAnalyzerLayer } from "./video-analyzer.server";
import { Layer } from "effect";
import { productsLayer } from "./products.server";
import { referencesLayer } from "./references.server";
import { briefsLayer } from "./briefs.server";
import { jobsLayer } from "./jobs.server";
import { jobRecoveryLayer } from "./job-recovery.server";
import { workflowRunsLayer } from "./workflow-runs.server";
import { shareLinksLayer } from "./share-links.server";
import { workspacesLayer } from "./workspaces.server";

export const domainLayer = Layer.mergeAll(
  mediaStoreLayer,
  videoAnalyzerLayer,
  productsLayer,
  referencesLayer,
  briefsLayer,
  jobsLayer,
  shareLinksLayer,
  workspacesLayer,
  jobRecoveryLayer.pipe(Layer.provide(Layer.mergeAll(jobsLayer, workflowRunsLayer))),
);
