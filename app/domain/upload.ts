export const videoContentTypes = ["video/mp4", "video/quicktime", "video/webm"];
export const videoMaximumSizeBytes = 500 * 1024 * 1024;
// Above 8 MiB, multipart lets the SDK retry individual parts instead of the whole video.
export const videoMultipartThresholdBytes = 8 * 1024 * 1024;
export const videoUploadLifetimeMs = 60 * 60 * 1000;
export function sourceVideoPathname(environment: string | undefined, workspaceId: string, sourceVideoId: string) {
  const prefix = environment === "production" || environment === "preview" ? environment : "development";
  return `${prefix}/workspaces/${workspaceId}/source-videos/${sourceVideoId}/original`;
}
