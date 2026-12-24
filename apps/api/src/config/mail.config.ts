import { registerAs } from '@nestjs/config';
import { MailConfig } from './config.type';

export default registerAs('mail', (): MailConfig => ({
  driver: (process.env.MAIL_DRIVER as 'log' | 'smtp') ?? 'log',
  smtpUrl: process.env.SMTP_URL || undefined,
  from: process.env.MAIL_FROM ?? 'SnapDine <no-reply@snapdine.app>',
}));
