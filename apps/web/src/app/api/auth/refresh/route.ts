import { NextResponse } from "next/server";
import {
  callApi,
  readRefreshCookie,
  toSessionResponse,
} from "@/lib/auth/session-routes";

// Exchanges the httpOnly refresh cookie for a fresh access token (and a
// rotated cookie). No cookie simply means "not signed in" — a 204, not an
// error, so page loads for signed-out visitors stay quiet.
export async function POST() {
  const refreshToken = readRefreshCookie();
  if (!refreshToken) {
    return new NextResponse(null, { status: 204 });
  }
  return toSessionResponse(
    await callApi("/auth/refresh", { body: { refreshToken } }),
    { clearCookieOnError: true },
  );
}
