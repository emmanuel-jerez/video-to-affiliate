export const workspaceMembershipRoles = ["owner", "member"] as const;
export const productVersionOrigins = ["user", "fixture"] as const;
export const versionOrigins = ["ai", "user_edit", "fixture"] as const;
export const sourceVideoStatuses = ["awaiting_upload", "uploaded"] as const;
export const jobKinds = ["analyze_reference", "generate_brief", "export_brief"] as const;
export const jobStatuses = ["queued", "running", "succeeded", "failed"] as const;
export const artifactKinds = ["source_video", "reference_frame", "brief_pdf"] as const;
