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
  private readonly branchTransporter?: nodemailer.Transporter;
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
    this.from = this.config.get<string>('SMTP_FROM', 'portlog@localhost');
    this.transporter = this.createTransport('SMTP');
    if (this.config.get<string>('BRANCH_SMTP_USER')?.trim()) {
      this.branchTransporter = this.createTransport('BRANCH_SMTP');
    }
  }

  private createTransport(prefix: 'SMTP' | 'BRANCH_SMTP'): nodemailer.Transporter {
    if (this.isTestMode) return nodemailer.createTransport({ jsonTransport: true });
    const user = this.config.get<string>(`${prefix}_USER`)?.trim();
    const secure = this.config.get<string>('SMTP_SECURE', 'false') === 'true';
    return nodemailer.createTransport({
      host: this.config.get<string>('SMTP_HOST', 'localhost'),
      port: this.config.get<number>('SMTP_PORT', 1025),
      secure,
      requireTLS: prefix === 'BRANCH_SMTP' && !secure,
      ...(user ? { auth: { user, pass: this.config.get<string>(`${prefix}_PASSWORD`, '') } } : {}),
    });
  }

  async send(opts: SendMailOptions): Promise<void> {
    const { to, cc, bcc, subject, attachments } = opts;
    const operationalFrom = opts.operationalContext
      ? await this.operationalSenders.resolve(opts.operationalContext)
      : undefined;
    const from = operationalFrom ?? this.from;
    // Choose once before submission. A failed delivery must never trigger a second send.
    const transport =
      operationalFrom && this.branchTransporter ? this.branchTransporter : this.transporter;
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
    await transport.sendMail({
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
