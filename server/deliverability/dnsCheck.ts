import dns from 'node:dns/promises';
import { DnsCheckResult } from '../../shared/types';

const FREE_WEBMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'ymail.com',
  'zoho.com',
  'icloud.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
]);

export async function checkSenderDomainDns(email: string): Promise<DnsCheckResult> {
  const atIdx = email.lastIndexOf('@');
  const domain = (atIdx >= 0 ? email.slice(atIdx + 1) : email).trim().toLowerCase();
  if (!domain || !domain.includes('.')) {
    throw new Error('Invalid email or domain for DNS check.');
  }

  const isFreeWebmail = FREE_WEBMAIL_DOMAINS.has(domain);

  let mxRecords: string[] = [];
  let mxOk = false;
  try {
    const mx = await dns.resolveMx(domain);
    mx.sort((a, b) => a.priority - b.priority);
    mxRecords = mx.map((m) => `${m.exchange} (pri ${m.priority})`);
    mxOk = mxRecords.length > 0;
  } catch {
    mxOk = false;
  }

  let spfRecord: string | null = null;
  let spfOk = false;
  try {
    const txtRows = await dns.resolveTxt(domain);
    const flat = txtRows.map((chunks) => chunks.join(''));
    spfRecord = flat.find((r) => /^v=spf1\b/i.test(r.trim())) ?? null;
    spfOk = Boolean(spfRecord);
  } catch {
    spfOk = false;
  }

  let dmarcRecord: string | null = null;
  let dmarcOk = false;
  try {
    const dmarcRows = await dns.resolveTxt(`_dmarc.${domain}`);
    const flat = dmarcRows.map((chunks) => chunks.join(''));
    dmarcRecord = flat.find((r) => /^v=DMARC1\b/i.test(r.trim())) ?? null;
    dmarcOk = Boolean(dmarcRecord);
  } catch {
    dmarcOk = false;
  }

  let summary = '';
  if (isFreeWebmail) {
    summary = `${domain} is a free webmail provider (SPF/DMARC managed by provider). Keep daily volume low or use Sender Warmup.`;
  } else if (spfOk && dmarcOk && mxOk) {
    summary = `${domain} has MX, SPF, and DMARC configured properly.`;
  } else {
    const missing = [
      !mxOk ? 'MX' : null,
      !spfOk ? 'SPF' : null,
      !dmarcOk ? 'DMARC' : null,
    ].filter(Boolean);
    summary = `${domain} is missing ${missing.join(', ')} record(s). Adding SPF & DMARC DNS records strongly improves inbox placement.`;
  }

  return {
    domain,
    isFreeWebmail,
    mxOk,
    mxRecords: mxRecords.slice(0, 5),
    spfOk,
    spfRecord,
    dmarcOk,
    dmarcRecord,
    summary,
  };
}
