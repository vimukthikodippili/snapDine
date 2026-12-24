import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { MailConfig } from '../../config/config.type';

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

// Outbound email behind one small port. MAIL_DRIVER=log (default) writes
// messages to the log for development; smtp delivers through SMTP_URL
// (any provider: SES, Resend, Postmark, Mailgun all speak SMTP).
//
// send() never throws: callers decide what a failed email means for the
// user (e.g. "invite created — copy the link instead").
@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger(MailService.name);
  private transporter?: Transporter;

  constructor(private readonly config: ConfigService) {}

  private get mail(): MailConfig {
    return this.config.get<MailConfig>('mail')!;
  }

  onModuleInit() {
    if (this.mail.driver === 'smtp' && this.mail.smtpUrl) {
      this.transporter = nodemailer.createTransport(this.mail.smtpUrl);
    }
  }

  get isLogOnly(): boolean {
    return this.mail.driver === 'log';
  }

  async send(message: MailMessage): Promise<boolean> {
    if (!this.transporter) {
      this.logger.log(
        { to: message.to, subject: message.subject },
        `[mail:log] ${message.subject}\n${message.text}`,
      );
      return true;
    }
    try {
      await this.transporter.sendMail({ from: this.mail.from, ...message });
      return true;
    } catch (error) {
      this.logger.error(
        { to: message.to, subject: message.subject, err: error },
        'Email delivery failed',
      );
      return false;
    }
  }
}
