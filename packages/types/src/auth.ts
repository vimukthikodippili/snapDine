import { UserRole } from './enums';

// `typ` is checked by each passport strategy as defense in depth on top of
// the per-token-type secrets, so a token minted for one purpose can never be
// accepted as another even if secrets were ever misconfigured to match.
export type TokenType = 'staff' | 'guest' | 'refresh' | 'qr';

// Decoded shape of the staff access-token JWT payload.
export interface JwtPayload {
  typ: 'staff';
  sub: string; // User.id
  role: UserRole;
  restaurantId: string | null; // null only for SUPER_ADMIN
  isOwner: boolean;
  sessionId: string; // Session.id — lets logout revoke the matching refresh token
}

// Decoded shape of the staff refresh-token JWT payload. `sessionId`
// correlates to a Session row so refresh tokens are revocable.
export interface JwtRefreshPayload {
  typ: 'refresh';
  sub: string; // User.id
  sessionId: string; // Session.id
}

// Decoded shape of the guest-session JWT payload, minted after a valid QR
// scan. Stateless — sessionId is not backed by a DB row (see Module 1 plan).
export interface GuestJwtPayload {
  typ: 'guest';
  restaurantId: string;
  tableId: string;
  sessionId: string;
  // The seated party this token belongs to (RestaurantTable.seatingId).
  // Once the table is cleared, the token can no longer act on the table.
  seatingId: string;
}

// Decoded shape of the QR token embedded in RestaurantTable.qrToken.
export interface QrTokenPayload {
  typ: 'qr';
  restaurantId: string;
  tableId: string;
}

// --- Response DTOs shared by apps/api and apps/web --------------------------

export interface AuthUserProfile {
  id: string;
  email: string;
  role: UserRole;
  restaurantId: string | null;
  isOwner: boolean;
  firstName: string | null;
  lastName: string | null;
}

export interface StaffTokenPair {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: string; // ISO-8601
}

export interface StaffAuthResponse extends StaffTokenPair {
  user: AuthUserProfile;
}

export interface GuestSessionResponse {
  accessToken: string;
  expiresAt: string; // ISO-8601
  restaurant: { id: string; name: string; slug: string; logoUrl: string | null };
  table: { id: string; label: string };
}
