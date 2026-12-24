"use client";

import type { UploadPurpose, UploadTicket } from "@snapdine/types";
import { useCallback, useState } from "react";
import { ApiError, errorMessage } from "@/lib/api-client";
import { useAuth } from "@/lib/auth/auth-context";

export interface UploadedImage {
  key: string;
  url: string;
}

// Multipart POST of the ticket's signed fields + file straight to storage
// (S3 or the local driver), with real progress events.
function postToStorage(ticket: UploadTicket, file: File, onProgress: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(ticket.fields)) form.append(name, value);
    form.append("file", file); // must be last for S3 POST policies

    const xhr = new XMLHttpRequest();
    xhr.open("POST", ticket.url);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let message = "The upload failed. Please try again.";
      if (xhr.status === 413) message = "That image is too large.";
      if (xhr.status === 415) message = "That file isn't a supported image (JPG, PNG or WebP).";
      if (xhr.status === 401 || xhr.status === 403) message = "The upload link expired. Please try again.";
      reject(new Error(message));
    };
    xhr.onerror = () => reject(new Error("Upload interrupted — check your connection and try again."));
    xhr.send(form);
  });
}

// Ticket → direct upload → { key, url }. The caller saves `key` on the
// record (menu item photo, restaurant logo); the API verifies it exists.
export function useImageUpload(purpose: UploadPurpose) {
  const { authFetch } = useAuth();
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const upload = useCallback(
    async (file: File): Promise<UploadedImage | null> => {
      setUploading(true);
      setProgress(0);
      setError(null);
      try {
        const ticket = await authFetch<UploadTicket>("/admin/uploads", {
          method: "POST",
          body: { purpose, contentType: file.type, size: file.size },
        });
        await postToStorage(ticket, file, setProgress);
        return { key: ticket.key, url: ticket.publicUrl };
      } catch (err) {
        setError(err instanceof ApiError ? errorMessage(err) : (err as Error).message);
        return null;
      } finally {
        setUploading(false);
      }
    },
    [authFetch, purpose],
  );

  return { upload, uploading, progress, error, clearError: () => setError(null) };
}
