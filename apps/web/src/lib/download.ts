"use client";

import type { ApiErrorBody } from "@snapdine/types";
import { ApiError, API_BASE_URL } from "@/lib/api-client";

// Authenticated file download (QR images, PDFs): a plain <a href> can't
// send the bearer token, so fetch the blob and hand it to the browser.
export async function downloadFile(
  path: string,
  token: string | null,
  fallbackName: string,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  } catch {
    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "Can't reach SnapDine. Check your connection and try again.",
    });
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as ApiErrorBody | null;
    throw new ApiError({
      status: response.status,
      code: body?.code ?? "UNKNOWN",
      message: body?.message ?? "The download failed. Please try again.",
    });
  }

  const disposition = response.headers.get("content-disposition") ?? "";
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before revoking.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
