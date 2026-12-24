import { MailMessage } from './mail.service';

// Everything interpolated into HTML is user-controlled (names, restaurant
// names), so it's escaped — an invite must never become an injection vector.
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ROLE_LABELS: Record<string, string> = {
  RESTAURANT_ADMIN: 'a manager',
  WAITER: 'a waiter',
  KITCHEN: 'kitchen staff',
};

export function staffInviteEmail(input: {
  to: string;
  firstName: string | null;
  restaurantName: string;
  inviterName: string | null;
  role: string;
  inviteUrl: string;
  expiresAt: Date;
}): MailMessage {
  const role = ROLE_LABELS[input.role] ?? 'a team member';
  const greeting = input.firstName ? `Hi ${input.firstName},` : 'Hi,';
  const by = input.inviterName
    ? `${input.inviterName} has invited you`
    : "You've been invited";
  const expires = input.expiresAt.toUTCString();

  const text = [
    greeting,
    '',
    `${by} to join ${input.restaurantName} on SnapDine as ${role}.`,
    '',
    `Accept the invitation and set your password: ${input.inviteUrl}`,
    '',
    `This link works once and expires on ${expires}.`,
    "If you weren't expecting this, you can ignore this email.",
  ].join('\n');

  const e = escapeHtml;
  const html = `<!doctype html>
<html><body style="margin:0;background:#f6f4f2;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1c1917">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:16px;padding:32px">
        <tr><td style="font-size:20px;font-weight:800">Snap<span style="color:#c2410c">Dine</span></td></tr>
        <tr><td style="padding-top:24px;font-size:16px;line-height:1.6">
          <p style="margin:0 0 12px">${e(greeting)}</p>
          <p style="margin:0 0 24px">${e(by)} to join <strong>${e(input.restaurantName)}</strong> as ${e(role)}.</p>
          <a href="${e(input.inviteUrl)}" style="display:inline-block;background:#c2410c;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px">Accept invitation</a>
          <p style="margin:24px 0 0;font-size:13px;color:#78716c">This link works once and expires on ${e(expires)}. If you weren't expecting this, you can ignore this email.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;

  return {
    to: input.to,
    subject: `You're invited to join ${input.restaurantName} on SnapDine`,
    html,
    text,
  };
}
