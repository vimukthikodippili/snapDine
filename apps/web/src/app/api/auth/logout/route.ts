import { NextResponse } from "next/server";
import { callApi, clearRefreshCookie } from "@/lib/auth/session-routes";

// Revokes the server-side session (best effort) and always clears the
// cookie, so the user is signed out locally even if the API is unreachable.
export async function POST(request: Request) {
  const authorization = request.headers.get("authorization");
  const token = authorization?.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : undefined;
  if (token) {
    await callApi("/auth/logout", { token });
  }
  const response = new NextResponse(null, { status: 204 });
  clearRefreshCookie(response);
  return response;
}
