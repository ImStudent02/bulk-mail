import { SenderPresetInfo } from '../shared/types';

export const SENDER_PRESETS: SenderPresetInfo[] = [
  {
    id: 'gmail',
    label: 'Gmail / Google Workspace',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecure: true,
    defaultDailyLimit: 50,
    hint: 'Enable 2-Step Verification and generate an App Password (do not use your regular Gmail login password). Keep daily volume conservative (30-100/day) for promo outreach.',
  },
  {
    id: 'outlook',
    label: 'Outlook / Office 365',
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    smtpSecure: false,
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    imapSecure: true,
    defaultDailyLimit: 50,
    hint: 'Uses STARTTLS on port 587. Ensure Authenticated SMTP is enabled on the mailbox.',
  },
  {
    id: 'brevo',
    label: 'Brevo (Free 300/day)',
    smtpHost: 'smtp-relay.brevo.com',
    smtpPort: 587,
    smtpSecure: false,
    imapHost: '',
    imapPort: 993,
    imapSecure: true,
    defaultDailyLimit: 300,
    hint: 'Create a free Brevo account, verify your sender/domain, and copy your SMTP login + SMTP key.',
  },
  {
    id: 'mailjet',
    label: 'Mailjet (Free 200/day)',
    smtpHost: 'in-v3.mailjet.com',
    smtpPort: 587,
    smtpSecure: false,
    imapHost: '',
    imapPort: 993,
    imapSecure: true,
    defaultDailyLimit: 200,
    hint: 'Use your Mailjet API Key as SMTP User and Secret Key as SMTP Password.',
  },
  {
    id: 'zoho',
    label: 'Zoho Mail',
    smtpHost: 'smtp.zoho.com',
    smtpPort: 465,
    smtpSecure: true,
    imapHost: 'imap.zoho.com',
    imapPort: 993,
    imapSecure: true,
    defaultDailyLimit: 50,
    hint: 'Use an application-specific password if 2FA is active on your Zoho account.',
  },
  {
    id: 'custom',
    label: 'Custom SMTP / cPanel / Hostinger',
    smtpHost: '',
    smtpPort: 587,
    smtpSecure: false,
    imapHost: '',
    imapPort: 993,
    imapSecure: true,
    defaultDailyLimit: 100,
    hint: 'Enter your hosting provider or domain SMTP host, port (465 SSL or 587 STARTTLS), and credentials.',
  },
];

export const DEFAULT_AI_SYSTEM_PROMPT = `You are helping rewrite a promotional or announcement email so that each recipient gets a slightly different wording while the core announcement, value, numbers, promo codes, dates, and URLs remain 100% accurate and identical in meaning.

Rules:
- Keep the exact same core insight, offer, facts, dates, promo codes, and links.
- Do NOT invent new claims, discounts, guarantees, or fake facts.
- Naturally vary the opening, sentence phrasing, and transitions so emails are not word-for-word identical.
- Keep the tone friendly, concise, natural, and human (avoid spammy hype, ALL CAPS, or excessive exclamation marks).
- Preserve every token listed under PROTECTED TOKENS verbatim.`;
