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

export interface DomainMxResolver {
  resolveMx: (domain: string) => Promise<Array<{ exchange: string; priority: number }>>;
  resolve4: (domain: string) => Promise<string[]>;
  resolve6: (domain: string) => Promise<string[]>;
}

function getDnsErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    return String((err as { code?: unknown }).code ?? '').toUpperCase();
  }
  return '';
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return await new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error('DNS lookup timeout') as Error & { code?: string };
      err.code = 'ETIMEOUT';
      reject(err);
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function checkSingleDomainMx(
  domain: string,
  timeoutMs: number,
  resolver: DomainMxResolver
): Promise<'ok' | 'timeout' | string> {
  if (FREE_WEBMAIL_DOMAINS.has(domain)) return 'ok';

  try {
    const mx = await withTimeout(resolver.resolveMx(domain), timeoutMs);
    if (Array.isArray(mx) && mx.length > 0) {
      return 'ok';
    }
  } catch (err) {
    const code = getDnsErrorCode(err);
    if (code === 'ENOTFOUND' || code === 'NXDOMAIN') {
      return `Domain not found (${code})`;
    }
    if (code !== 'ENODATA') {
      return 'timeout';
    }
  }

  // RFC 5321 allows fallback to A/AAAA if no explicit MX record exists
  try {
    const a4 = await withTimeout(resolver.resolve4(domain), timeoutMs);
    if (Array.isArray(a4) && a4.length > 0) return 'ok';
  } catch (err) {
    const code = getDnsErrorCode(err);
    if (code === 'ENOTFOUND' || code === 'NXDOMAIN') {
      return `Domain not found (${code})`;
    }
    if (code !== 'ENODATA') {
      return 'timeout';
    }
  }

  try {
    const a6 = await withTimeout(resolver.resolve6(domain), timeoutMs);
    if (Array.isArray(a6) && a6.length > 0) return 'ok';
  } catch (err) {
    const code = getDnsErrorCode(err);
    if (code === 'ENOTFOUND' || code === 'NXDOMAIN') {
      return `Domain not found (${code})`;
    }
    if (code !== 'ENODATA') {
      return 'timeout';
    }
  }

  return 'Domain has no mail server (no MX/A records)';
}

export async function verifyEmailDomainsMx(
  emailsOrDomains: string[],
  options?: {
    concurrency?: number;
    timeoutMs?: number;
    resolver?: DomainMxResolver;
  }
): Promise<{
  checkedDomains: number;
  deadDomains: Map<string, string>;
  timeoutDomains: number;
}> {
  const concurrency = Math.max(1, Math.min(40, options?.concurrency ?? 20));
  const timeoutMs = Math.max(500, options?.timeoutMs ?? 4000);
  const resolver: DomainMxResolver = options?.resolver ?? {
    resolveMx: (d) => dns.resolveMx(d),
    resolve4: (d) => dns.resolve4(d),
    resolve6: (d) => dns.resolve6(d),
  };

  const uniqueDomains = Array.from(
    new Set(
      emailsOrDomains
        .map((raw) => {
          const trimmed = raw.trim().toLowerCase();
          const atIdx = trimmed.lastIndexOf('@');
          return atIdx >= 0 ? trimmed.slice(atIdx + 1) : trimmed;
        })
        .filter((d) => d.includes('.'))
    )
  );

  const deadDomains = new Map<string, string>();
  let timeoutDomains = 0;

  for (let i = 0; i < uniqueDomains.length; i += concurrency) {
    const batch = uniqueDomains.slice(i, i + concurrency);
    const outcomes = await Promise.all(
      batch.map(async (domain) => ({
        domain,
        status: await checkSingleDomainMx(domain, timeoutMs, resolver),
      }))
    );
    for (const item of outcomes) {
      if (item.status === 'timeout') {
        timeoutDomains++;
      } else if (item.status !== 'ok') {
        deadDomains.set(item.domain, item.status);
      }
    }
  }

  return {
    checkedDomains: uniqueDomains.length,
    deadDomains,
    timeoutDomains,
  };
}
