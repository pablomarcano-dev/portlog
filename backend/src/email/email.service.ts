import { EmailDeliveryService } from './email-delivery.service.js';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { wrapPlainTextEmailBody } from './email-body.util.js';
import {
  OperationalEmailSenderService,
  type OperationalSenderContext,
} from './operational-email-sender.service.js';

export interface SendMailOptions {
  operationalContext?: OperationalSenderContext;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  html: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
}

export interface SentEmailRecord {
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  html: string;
  attachmentFilenames: string[];
  sentAt: string;
}

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly transporter: nodemailer.Transporter;
  private readonly from: string;
  private readonly isTestMode: boolean;

  /**
   * In-memory store of sent emails — only populated when NODE_ENV=test.
   * Exposed via GET /api/test/__sent-emails for Cypress assertions.
   */
  readonly sentEmails: SentEmailRecord[] = [];

  constructor(
    private readonly config: ConfigService,
    private readonly operationalSenders: OperationalEmailSenderService,
    @Optional() private readonly delivery?: EmailDeliveryService,
  ) {
    this.isTestMode = process.env['NODE_ENV'] === 'test';
    const smtpUser = this.config.get<string>('SMTP_USER');
    this.from = this.config.get<string>('SMTP_FROM', 'portlog@localhost');

    if (this.isTestMode) {
      // JSON transport: captures mail objects in memory without opening a socket.
      this.transporter = nodemailer.createTransport({ jsonTransport: true });
    } else {
      this.transporter = nodemailer.createTransport({
        host: this.config.get<string>('SMTP_HOST', 'localhost'),
        port: this.config.get<number>('SMTP_PORT', 1025),
        secure: this.config.get<string>('SMTP_SECURE', 'false') === 'true',
        ...(smtpUser
          ? {
              auth: {
                user: smtpUser,
                pass: this.config.get<string>('SMTP_PASSWORD', ''),
              },
            }
          : {}),
      });
    }
  }

  async send(opts: SendMailOptions): Promise<void> {
    const { to, cc, bcc, subject, attachments } = opts;
    const from = opts.operationalContext
      ? ((await this.operationalSenders.resolve(opts.operationalContext)) ?? this.from)
      : this.from;
    // Callers may hand over either HTML or the plain text an agent typed; a
    // plain-text body sent as an HTML part loses every line break. See
    // email-body.util.ts — already-HTML bodies pass through unchanged.
    const html = wrapPlainTextEmailBody(opts.html);

    this.logger.log({
      event: 'email.send',
      from,
      to,
      cc,
      subject,
    });

    await this.delivery?.beforeSend();
    await this.transporter.sendMail({
      from,
      to: to.join(', '),
      cc: cc?.join(', '),
      bcc: bcc?.join(', '),
      subject,
      html,
      attachments: attachments?.map((a) => ({
        filename: a.filename,
        content: a.content,
        contentType: a.contentType,
      })),
    });

    this.delivery?.accepted();
    if (this.isTestMode) {
      this.sentEmails.push({
        from,
        to,
        cc: cc ?? [],
        subject,
        html,
        attachmentFilenames: attachments?.map((a) => a.filename) ?? [],
        sentAt: new Date().toISOString(),
      });
    }
  }

  /** Clears the in-memory sent-emails store. Only useful in test mode. */
  clearSentEmails(): void {
    this.sentEmails.length = 0;
  }
}
