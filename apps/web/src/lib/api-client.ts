import type { ApiErrorBody, ApiErrorDetail } from "@snapdine/types";

const API_ORIGIN = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5001";
export const API_BASE_URL = `${API_ORIGIN.replace(/\/+$/, "")}/api/v1`;

const DEFAULT_TIMEOUT_MS = 15_000;

// Codes produced client-side when no API response exists to read one from.
export type ClientErrorCode = "NETWORK_ERROR" | "TIMEOUT" | "UNKNOWN";

// Every failed request surfaces as one of these, whatever went wrong —
// components branch on `code` (stable) and show `message` (human-friendly).
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorBody["code"] | ClientErrorCode;
  readonly details: ApiErrorDetail[];
  readonly requestId?: string;

  constructor(init: {
    status: number;
    code: ApiError["code"];
    message: string;
    details?: ApiErrorDetail[];
    requestId?: string;
  }) {
    super(init.message);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.details = init.details ?? [];
    this.requestId = init.requestId;
  }

  /** Field-level validation messages keyed by dotted field path. */
  fieldErrors(): Record<string, string> {
    const fields: Record<string, string> = {};
    for (const detail of this.details) {
      if (detail.field && !fields[detail.field]) {
        fields[detail.field] = detail.message;
      }
    }
    return fields;
  }
}

function isApiErrorBody(body: unknown): body is ApiErrorBody {
  return (
    typeof body === "object" &&
    body !== null &&
    typeof (body as ApiErrorBody).code === "string" &&
    typeof (body as ApiErrorBody).message === "string"
  );
}

export interface RequestOptions extends Omit<RequestInit, "body"> {
  token?: string | null;
  body?: unknown;
  timeoutMs?: number;
  /** Override the base URL, e.g. "" for same-origin Next route handlers. */
  baseUrl?: string;
}

const DEVICE_KEY = "snapdine.device-id";
let deviceId: string | null = null;

/**
 * A random id for this browser, kept in localStorage. The activity log uses
 * it to tell "a new device signed in" apart from a familiar one. It
 * identifies nothing about the person and never leaves our own API.
 */
export function browserDeviceId(): string | null {
  if (typeof window === "undefined") return null;
  if (deviceId) return deviceId;
  try {
    deviceId = window.localStorage.getItem(DEVICE_KEY);
    if (!deviceId || !/^[A-Za-z0-9-]{8,64}$/.test(deviceId)) {
      deviceId = crypto.randomUUID();
      window.localStorage.setItem(DEVICE_KEY, deviceId);
    }
  } catch {
    // Private mode / storage blocked: one id per page load is still useful.
    deviceId ??= typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : null;
  }
  return deviceId;
}

// Thin fetch wrapper every app module builds on: JSON in/out, bearer token,
// timeout, and normalisation of *every* failure mode into ApiError.
export async function apiFetch<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const {
    token,
    body,
    headers,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    baseUrl = API_BASE_URL,
    signal,
    ...rest
  } = options;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), timeoutMs);
  signal?.addEventListener("abort", () => controller.abort(signal.reason));

  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      ...rest,
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(baseUrl === API_BASE_URL && browserDeviceId() ? { "x-device-id": browserDeviceId()! } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (controller.signal.aborted && controller.signal.reason === "timeout") {
      throw new ApiError({
        status: 0,
        code: "TIMEOUT",
        message: "The server is taking too long to respond. Please try again.",
      });
    }
    if (signal?.aborted) throw error; // caller cancelled — not an app error
    throw new ApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "Can't reach SnapDine. Check your connection and try again.",
    });
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const payload: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    if (isApiErrorBody(payload)) {
      throw new ApiError({
        status: response.status,
        code: payload.code,
        message: payload.message,
        details: payload.details,
        requestId: payload.requestId ?? response.headers.get("x-request-id") ?? undefined,
      });
    }
    // Not our envelope (proxy/CDN error page, etc.).
    throw new ApiError({
      status: response.status,
      code: "UNKNOWN",
      message:
        response.status >= 500
          ? "Something went wrong on our side. Please try again."
          : "The request could not be completed.",
      requestId: response.headers.get("x-request-id") ?? undefined,
    });
  }

  return payload as T;
}

// Best-effort human message for anything thrown.
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return "Something unexpected happened. Please try again.";
}
