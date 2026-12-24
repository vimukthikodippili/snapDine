import { callApi, toSessionResponse } from "@/lib/auth/session-routes";

// Accepting an invite creates the account and signs the person in, so it
// goes through the same cookie-setting proxy as login and registration.
export async function POST(
  request: Request,
  { params }: { params: { token: string } },
) {
  const body = await request.json().catch(() => ({}));
  return toSessionResponse(
    await callApi(`/auth/invites/${encodeURIComponent(params.token)}/accept`, { body }),
  );
}
