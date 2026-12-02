import nodemailer from 'nodemailer';
import { InternalSenderRecord } from '../db';

export interface OutgoingAttachment {
  filename: string;
  path: string;
  contentType?: string;
}

export interface OutgoingEmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  unsubscribeUrl?: string;
  attachments?: OutgoingAttachment[];
}

export interface MailTransport {
  verify(sender: InternalSenderRecord): Promise<{ ok: boolean; message: string }>;
  send(sender: InternalSenderRecord, message: OutgoingEmailMessage): Promise<{ messageId: string }>;
}

export class NodemailerTransport implements MailTransport {
  private createTransporter(sender: InternalSenderRecord) {
    return nodemailer.createTransport({
      host: sender.smtpHost,
      port: sender.smtpPort,
      secure: sender.smtpSecure,
      auth: {
        user: sender.smtpUser,
        pass: sender.smtpPass,
      },
      connectionTimeout: 12000,
      greetingTimeout: 12000,
      socketTimeout: 20000,
    });
  }

  async verify(sender: InternalSenderRecord): Promise<{ ok: boolean; message: string }> {
    const transporter = this.createTransporter(sender);
    try {
      await transporter.verify();
      return {
        ok: true,
        message: `SMTP connection verified for ${sender.email} (${sender.smtpHost}:${sender.smtpPort}).`,
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      };
    } finally {
      transporter.close();
    }
  }

  async send(
    sender: InternalSenderRecord,
    message: OutgoingEmailMessage
  ): Promise<{ messageId: string }> {
    const transporter = this.createTransporter(sender);
    try {
      const fromHeader = sender.name
        ? `"${sender.name.replace(/"/g, '')}" <${sender.email}>`
        : sender.email;

      const headers: Record<string, string> = {};
      if (message.unsubscribeUrl) {
        headers['List-Unsubscribe'] = `<${message.unsubscribeUrl}>`;
        headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
      }

      const info = await transporter.sendMail({
        from: fromHeader,
        replyTo: sender.replyTo || undefined,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        headers,
        attachments:
          message.attachments && message.attachments.length > 0
            ? message.attachments
            : undefined,
      });

      return { messageId: info.messageId || 'sent' };
    } finally {
      transporter.close();
    }
  }
}
