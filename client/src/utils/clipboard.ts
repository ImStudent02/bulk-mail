import type { CampaignDTO, CampaignJobDTO } from '../../../shared/types';

/**
 * Copies text reliably on both HTTPS/localhost and plain HTTP LAN URLs.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea fallback
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function formatCampaignLogsText(
  campaign: CampaignDTO,
  jobs: CampaignJobDTO[]
): string {
  const header = [
    `Campaign: ${campaign.name}`,
    `Status: ${campaign.status.toUpperCase()} | List: ${campaign.listName}`,
    `Counts: Sent=${campaign.sentCount}, Pending=${campaign.pendingCount}, Failed=${campaign.failedCount}, Skipped=${campaign.skippedCount}, Total=${campaign.totalJobs}`,
    `Exported: ${new Date().toISOString()}`,
    `------------------------------------------------------------`,
  ];

  const lines = jobs.map((j) => {
    const parts = [
      `[${j.status.toUpperCase()}]`,
      j.recipientEmail,
      j.senderEmail ? `via ${j.senderEmail}` : '',
      j.sentAt ? `@ ${j.sentAt}` : '',
    ].filter(Boolean);

    let line = parts.join(' ');
    if (j.finalSubject) line += ` | Subject: ${j.finalSubject}`;
    if (j.aiUsed) line += ` | Mode: ${j.aiUsed}`;
    if (j.errorMessage) line += ` | Error: ${j.errorMessage}`;
    return line;
  });

  return [...header, ...lines].join('\n');
}

function escapeCsvCell(val: unknown): string {
  const str = String(val ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatCampaignLogsCsv(jobs: CampaignJobDTO[]): string {
  const headers = [
    'Recipient Email',
    'Status',
    'From Sender',
    'Subject',
    'AI / Mode',
    'Attempts',
    'Sent At',
    'Error Message',
  ];
  const rows = jobs.map((j) =>
    [
      j.recipientEmail,
      j.status,
      j.senderEmail ?? '',
      j.finalSubject ?? '',
      j.aiUsed ?? '',
      j.attempts,
      j.sentAt ?? '',
      j.errorMessage ?? '',
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  return [headers.join(','), ...rows].join('\r\n');
}
