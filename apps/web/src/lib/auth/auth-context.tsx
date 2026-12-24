"use client";

import type { AuthUserProfile } from "@snapdine/types";
import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { ApiError, apiFetch, type RequestOptions } from "@/lib/api-client";

// Mirrors ClientSession from session-routes.ts (server-only module).
interface ClientSession {
  accessToken: string;
  accessTokenExpiresAt: string;
  user: AuthUserProfile;
}

type AuthStatus = "loading" | "authenticated" | "anonymous";

interface AuthContextValue {
  status: AuthStatus;
  user: AuthUserProfile | null;
  login: (email: string, password: string) => Promise<AuthUserProfile>;
  register: (payload: unknown) => Promise<AuthUserProfile>;
  /** Accept a staff invitation: creates the account and signs in. */
  acceptInvite: (token: string, payload: unknown) => Promise<AuthUserProfile>;
  logout: () => Promise<void>;
  /** apiFetch with the staff token attached and one transparent refresh on expiry. */
  authFetch: <T>(path: string, options?: RequestOptions) => Promise<T>;
  getAccessToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// The access token lives only in memory (module scope), never in
// localStorage, so an XSS payload can't lift a long-lived credential. The
// refresh token is in an httpOnly cookie handled by /api/auth/* routes.
let accessToken: string | null = null;
let refreshInFlight: Promise<ClientSession | null> | null = null;

const sameOrigin = { baseUrl: "", method: "POST" } as const;

// Refresh tokens are single-use (the API revokes every session if one is
// replayed). Concurrent refreshes — React StrictMode's double effect, many
// requests expiring at once, two tabs reloading together — would replay the
// same cookie. Dedupe within the tab, and serialise across tabs with the Web
// Locks API so each tab's request carries the already-rotated cookie.
/**
 * A refresh that failed for network reasons (dropped Wi-Fi, server down)
 * says nothing about the session: keep the user signed in and let the
 * caller retry. Only an actual "no" from the auth server signs them out.
 */
function transientFailure(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === "NETWORK_ERROR" || error.code === "TIMEOUT" || error.status >= 500)
  );
}

async function refreshOrSignOut(): Promise<ClientSession | null> {
  try {
    return await refreshSession();
  } catch (error) {
    if (transientFailure(error)) throw error;
    return null;
  }
}

function refreshSession(): Promise<ClientSession | null> {
  if (refreshInFlight) return refreshInFlight;

  const run = async (): Promise<ClientSession | null> =>
    (await apiFetch<ClientSession | undefined>("/api/auth/refresh", sameOrigin)) ??
    null;
  const withLock = async (): Promise<ClientSession | null> =>
    typeof navigator !== "undefined" && navigator.locks
      ? await navigator.locks.request("snapdine-auth-refresh", run)
      : run();
  const inFlight = withLock().finally(() => {
    refreshInFlight = null;
  });
  refreshInFlight = inFlight;
  return inFlight;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<AuthUserProfile | null>(null);

  const applySession = useCallback((session: ClientSession | null) => {
    accessToken = session?.accessToken ?? null;
    setUser(session?.user ?? null);
    setStatus(session ? "authenticated" : "anonymous");
  }, []);

  // Restore the session on page load from the refresh cookie, if any.
  useEffect(() => {
    refreshSession()
      .then(applySession)
      .catch(() => applySession(null));
  }, [applySession]);

  const login = useCallback(
    async (email: string, password: string) => {
      const session = await apiFetch<ClientSession>("/api/auth/login", {
        ...sameOrigin,
        body: { email, password },
      });
      applySession(session);
      return session.user;
    },
    [applySession],
  );

  const register = useCallback(
    async (payload: unknown) => {
      const session = await apiFetch<ClientSession>("/api/auth/register", {
        ...sameOrigin,
        body: payload,
      });
      applySession(session);
      return session.user;
    },
    [applySession],
  );

  const acceptInvite = useCallback(
    async (token: string, payload: unknown) => {
      const session = await apiFetch<ClientSession>(
        `/api/auth/invites/${encodeURIComponent(token)}/accept`,
        { ...sameOrigin, body: payload },
      );
      applySession(session);
      return session.user;
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    const token = accessToken;
    applySession(null);
    queryClient.clear();
    await apiFetch("/api/auth/logout", { ...sameOrigin, token }).catch(() => {
      // Local sign-out already happened; the cookie route always clears.
    });
  }, [applySession, queryClient]);

  const getAccessToken = useCallback(async () => {
    if (accessToken) return accessToken;
    const session = await refreshOrSignOut();
    applySession(session);
    return session?.accessToken ?? null;
  }, [applySession]);

  const authFetch = useCallback(
    async <T,>(path: string, options: RequestOptions = {}): Promise<T> => {
      try {
        return await apiFetch<T>(path, { ...options, token: accessToken });
      } catch (error) {
        const expired =
          error instanceof ApiError &&
          error.status === 401 &&
          (error.code === "AUTH_TOKEN_EXPIRED" || !accessToken);
        if (!expired) throw error;

        // A network blip mid-refresh throws here (still signed in).
        const session = await refreshOrSignOut();
        applySession(session);
        if (!session) throw error;
        return apiFetch<T>(path, { ...options, token: session.accessToken });
      }
    },
    [applySession],
  );

  const value = useMemo(
    () => ({ status, user, login, register, acceptInvite, logout, authFetch, getAccessToken }),
    [status, user, login, register, acceptInvite, logout, authFetch, getAccessToken],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used inside <AuthProvider>");
  }
  return context;
}
