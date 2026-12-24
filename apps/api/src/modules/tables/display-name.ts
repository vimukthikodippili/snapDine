// "Asha Rao", or the email when no name is set. Shared by every staff-facing
// payload (floor, logs, assignments) so names read the same everywhere.
export function displayName(user: {
  firstName: string | null;
  lastName: string | null;
  email: string;
}): string {
  return (
    [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email
  );
}
