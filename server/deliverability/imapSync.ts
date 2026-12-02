import { ImapFlow } from 'imapflow';
import { ImapSyncResult } from '../../shared/types';
import { AppDatabase, InternalSenderRecord } from '../db';

export interface ImapClassification {
  kind: 'bounce' | 'unsubscribe' | 'none';
  emails: string[];
}

export function classifyImapMessage(params: {
  fromAddress: string;
  subject: string;
  bodyText: string;
  senderEmail: string;
}): ImapClassification {
  const selfLower = params.senderEmail.trim().toLowerCase();
  const fromLower = params.fromAddress.trim().toLowerCase();
  const subjectLower = params.subject.toLowerCase();
  const bodySnippet = params.bodyText.slice(0, 12000);

  const isDaemonFrom =
    /mailer-daemon|postmaster|mail[-_ ]?delivery|bounce|noreply/i.test(fromLower);
  const isBounceSubject =
    /undelivered|delivery status|delivery failure|returned mail|failure notice|mail delivery failed|undeliverable/i.test(
      subjectLower
    );
  const hasBounceCode =
    /\b(550|551|553|554|5\.1\.1|5\.0\.0|user unknown|no such user|mailbox unavailable|recipient address rejected|does not exist)\b/i.test(
      bodySnippet
    );

  if ((isDaemonFrom || isBounceSubject) && (hasBounceCode || isBounceSubject)) {
    const found = new Set<string>();

    // Prefer RFC 3464 Final-Recipient / Original-Recipient / X-Failed-Recipients headers
    const headerMatches = bodySnippet.matchAll(
      /(?:Final-Recipient|Original-Recipient|X-Failed-Recipients)\s*:\s*(?:rfc822;\s*)?([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/gi
    );
    for (const m of headerMatches) {
      const email = m[1].toLowerCase();
      if (email !== selfLower && !/mailer-daemon|postmaster/i.test(email)) {
        found.add(email);
      }
    }

    // Fallback scan for any recipient email mentioned in the DSN body
    if (found.size === 0) {
      const allEmails = bodySnippet.match(
        /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
      );
      for (const raw of allEmails ?? []) {
        const email = raw.toLowerCase();
        if (
          email !== selfLower &&
          email !== fromLower &&
          !/mailer-daemon|postmaster|noreply|no-reply/i.test(email)
        ) {
          found.add(email);
        }
      }
    }

    if (found.size > 0) {
      return { kind: 'bounce', emails: Array.from(found) };
    }
  }

  // Unsubscribe reply detection
  const unsubText = `${params.subject}\n${bodySnippet.slice(0, 500)}`;
  if (
    fromLower &&
    fromLower !== selfLower &&
    !isDaemonFrom &&
    /\b(unsubscribe|opt[-\s]?out|remove\s+me|stop\s+(?:sending|emailing))\b/i.test(
      unsubText
    )
  ) {
    return { kind: 'unsubscribe', emails: [fromLower] };
  }

  return { kind: 'none', emails: [] };
}

export async function syncSenderImapInbox(
  sender: InternalSenderRecord,
  db: AppDatabase
): Promise<ImapSyncResult> {
  if (!sender.imapHost) {
    return {
      ok: false,
      checkedMessages: 0,
      bouncesAdded: 0,
      unsubscribesAdded: 0,
      details: [],
      message: `IMAP host is not configured for ${sender.email}. Edit the sender and set IMAP Host under Advanced Settings.`,
    };
  }

  const client = new ImapFlow({
    host: sender.imapHost,
    port: sender.imapPort || 993,
    secure: sender.imapSecure,
    auth: {
      user: sender.smtpUser,
      pass: sender.smtpPass,
    },
    logger: false,
  });

  let checkedMessages = 0;
  let bouncesAdded = 0;
  let unsubscribesAdded = 0;
  const details: string[] = [];

  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });
    try {
      const sinceDate = new Date(Date.now() - 14 * 86_400_000);
      const uids = await client.search({ since: sinceDate }, { uid: true });
      const recentUids = Array.isArray(uids) ? uids.slice(-100) : [];

      if (recentUids.length > 0) {
        for await (const msg of client.fetch(
          recentUids,
          { envelope: true, source: true },
          { uid: true }
        )) {
          checkedMessages++;
          const fromAddress = msg.envelope?.from?.[0]?.address ?? '';
          const subject = msg.envelope?.subject ?? '';
          const bodyText = msg.source ? msg.source.toString('utf8', 0, 16384) : '';

          const classified = classifyImapMessage({
            fromAddress,
            subject,
            bodyText,
            senderEmail: sender.email,
          });

          if (classified.kind === 'bounce') {
            for (const email of classified.emails) {
              if (!db.isSuppressed(email)) {
                db.addSuppression(email, 'bounced');
                bouncesAdded++;
                details.push(`Bounced: ${email}`);
              }
            }
          } else if (classified.kind === 'unsubscribe') {
            for (const email of classified.emails) {
              if (!db.isSuppressed(email)) {
                db.addSuppression(email, 'unsubscribed');
                unsubscribesAdded++;
                details.push(`Unsubscribed: ${email}`);
              }
            }
          }
        }
      }
    } finally {
      lock.release();
    }

    db.recordImapSync(sender.id);
    return {
      ok: true,
      checkedMessages,
      bouncesAdded,
      unsubscribesAdded,
      details: details.slice(0, 25),
      message: `Checked ${checkedMessages} recent email(s): added ${bouncesAdded} bounce(s) and ${unsubscribesAdded} unsubscribe(s) to Suppression list.`,
    };
  } catch (err) {
    return {
      ok: false,
      checkedMessages,
      bouncesAdded,
      unsubscribesAdded,
      details,
      message: `IMAP sync failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    await client.logout().catch(() => {});
  }
}
