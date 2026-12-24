import type { GuestSessionResponse } from "@snapdine/types";

// The guest session lives in localStorage (Module 6) so an installed PWA —
// or a tab closed mid-meal — picks up where the guest left off. It is
// short-lived (hours), scoped to one table's current party, and wiped as soon
// as the API says the seating has ended, so persisting it is low-risk.
const KEY = "snapdine.guest-session.v2";
const LAST_KEY = "snapdine.last-restaurant";

export interface StoredGuestSession extends GuestSessionResponse {
  /** The table QR this session came from — the guest app's URL prefix. */
  qrToken: string;
}

export interface LastRestaurant {
  id: string;
  name: string;
  logoUrl: string | null;
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function saveGuestSession(session: GuestSessionResponse, qrToken: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...session, qrToken } satisfies StoredGuestSession));
    localStorage.setItem(
      LAST_KEY,
      JSON.stringify({
        id: session.restaurant.id,
        name: session.restaurant.name,
        logoUrl: session.restaurant.logoUrl,
      } satisfies LastRestaurant),
    );
  } catch {
    // Storage disabled: the session still works for this page view.
  }
}

export function clearGuestSession(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing stored
  }
}

export function loadGuestSession(): StoredGuestSession | null {
  const session = read<StoredGuestSession>(KEY);
  if (!session?.accessToken || !session.qrToken) return null;
  if (new Date(session.expiresAt).getTime() <= Date.now()) {
    clearGuestSession();
    return null;
  }
  return session;
}

/** The restaurant visited last — the installed app's read-only fallback. */
export function loadLastRestaurant(): LastRestaurant | null {
  return read<LastRestaurant>(LAST_KEY);
}
