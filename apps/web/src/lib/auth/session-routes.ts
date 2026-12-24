import "server-only";

import type { ApiErrorBody, StaffAuthResponse } from "@snapdine/types";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

// Server-side helpers for the /api/auth/* route handlers, which proxy staff
// auth so the refresh token lives in an httpOnly cookie. JavaScript (and
// therefore any XSS payload) never sees the refresh token; the short-lived
// access token is held in memory only.

export const REFRESH_COOKIE = "sd_rt";

const API_ORIGIN = (
  process.env.API_INTERNAL_URL ??
  process.env.NEXT_PUBLIC_API_URL ??
  "http://localhost:5001"
).replace(/\/+$/, "");

/** What the browser receives instead of the raw token pair. */
export type ClientSession = Omit<StaffAuthResponse, "refreshToken">;

function errorBody(code: ApiErrorBody["code"], message: string, status: number) {
  const body: ApiErrorBody = {
    statusCode: status,
    code,
    message,
    timestamp: new Date().toISOString(),
  };
  return NextResponse.json(body, { status });
}

export async function callApi(
  path: string,
  init: { body?: unknown; token?: string; method?: string } = {},
): Promise<Response | NextResponse> {
  try {
    return await fetch(`${API_ORIGIN}/api/v1${path}`, {
      method: init.method ?? "POST",
      headers: {
        "Content-Type": "application/json",
        ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
    });
  } catch {
    return errorBody(
      "SERVICE_UNAVAILABLE" as ApiErrorBody["code"],
      "Can't reach the SnapDine service right now. Please try again shortly.",
      503,
    );
  }
}

// Refresh-cookie lifetime follows the refresh token's own `exp` claim, so
// the cookie never outlives (or dies before) the token inside it.
function secondsUntilExpiry(jwt: string): number {
  try {
    const payload = JSON.parse(
      Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"),
    ) as { exp?: number };
    if (payload.exp) return Math.max(payload.exp - Math.floor(Date.now() / 1000), 0);
  } catch {
    /* fall through */
  }
  return 60 * 60 * 24 * 30;
}

function setRefreshCookie(response: NextResponse, refreshToken: string) {
  response.cookies.set(REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/auth",
    maxAge: secondsUntilExpiry(refreshToken),
  });
}

export function clearRefreshCookie(response: NextResponse) {
  response.cookies.set(REFRESH_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/auth",
    maxAge: 0,
  });
}

export function readRefreshCookie(): string | undefined {
  return cookies().get(REFRESH_COOKIE)?.value;
}

// Converts the API's response into the browser response: on success, strip
// the refresh token into the cookie; on failure, pass the error envelope
// through untouched (same status, same code).
export async function toSessionResponse(
  apiResponse: Response | NextResponse,
  options: { clearCookieOnError?: boolean } = {},
): Promise<NextResponse> {
  if (apiResponse instanceof NextResponse) return apiResponse;

  const body = await apiResponse.json().catch(() => null);
  if (!apiResponse.ok) {
    const response = NextResponse.json(body, { status: apiResponse.status });
    if (options.clearCookieOnError) clearRefreshCookie(response);
    return response;
  }

  const { refreshToken, ...session } = body as StaffAuthResponse;
  const response = NextResponse.json(session satisfies ClientSession);
  setRefreshCookie(response, refreshToken);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
