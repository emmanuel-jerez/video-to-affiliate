import { useState } from "react";
import { useSubmit } from "react-router";
import { uploadPresigned } from "@vercel/blob/client";
import { videoContentTypes, videoMaximumSizeBytes, videoMultipartThresholdBytes } from "../domain/upload";

export function VideoUpload({ sourceVideoId, pathname }: { sourceVideoId: string; pathname: string }) {
  const submit = useSubmit();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  return (
    <section>
      <h2>Upload video</h2>
      <p>MP4, MOV, or WebM. Maximum size: 500 MB. Your video uploads to private storage.</p>
      <label>
        Video file{" "}
        <input
          type="file"
          accept={videoContentTypes.join(",")}
          disabled={busy}
          onChange={async (event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (!file) return;
            setError("");
            if (!videoContentTypes.includes(file.type) || file.size > videoMaximumSizeBytes) {
              setError("Choose an MP4, MOV, or WebM video no larger than 500 MB.");
              return;
            }
            setBusy(true);
            setProgress(0);
            try {
              await uploadPresigned(pathname, file, {
                access: "private",
                handleUploadUrl: `/references/${sourceVideoId}/upload`,
                contentType: file.type,
                multipart: file.size > videoMultipartThresholdBytes,
                onUploadProgress: (event) => setProgress(Math.round(event.percentage)),
              });
              await submit({ intent: "confirm-upload" }, { method: "post" });
            } catch {
              setError(
                "The upload could not be completed or was refused by the server. Reload to check for a completed upload, then try again.",
              );
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      {busy && (
        <p role="status">
          Uploading: {progress}% <progress aria-label="Video upload progress" value={progress} max={100} />
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
