import { callApi, toSessionResponse } from "@/lib/auth/session-routes";

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  return toSessionResponse(await callApi("/auth/register", { body }));
}
