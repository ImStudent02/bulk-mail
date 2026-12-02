import type { AttachmentRef, ContentLintWarning } from './types';

function normalizeVarKey(key: string): string {
  return key
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

const SPAM_TRIGGER_PATTERN =
  /\b(100%\s*free|act\s*now|guaranteed\s*winner|free\s*money|click\s*here\s*now|urgent\s*action\s*required|claim\s*your\s*prize|risk[\s-]*free)\b/i;

const SHORTENER_PATTERN =
  /https?:\/\/(?:bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|cutt\.ly|shorturl\.at)\//i;

export function lintCampaignContent(params: {
  subject: string;
  bodyText: string;
  bodyHtml: string;
  availableColumns: string[];
  includeUnsubscribe: boolean;
  attachments?: AttachmentRef[];
}): ContentLintWarning[] {
  const warnings: ContentLintWarning[] = [];
  const combined = `${params.subject}\n${params.bodyText}\n${params.bodyHtml}`;

  // 1. Check unknown {{variables}} against list columns
  if (params.availableColumns.length > 0) {
    const allowed = new Set<string>(['email', 'name']);
    for (const col of params.availableColumns) {
      allowed.add(col.toLowerCase());
      allowed.add(normalizeVarKey(col));
    }

    const unknownVars = new Set<string>();
    const matches = combined.matchAll(/\{\{\s*([^}|]+?)(?:\|([^}]*))?\s*\}\}/g);
    for (const m of matches) {
      const rawKey = (m[1] ?? '').trim();
      if (!rawKey) continue;
      const lower = rawKey.toLowerCase();
      const norm = normalizeVarKey(rawKey);
      if (!allowed.has(lower) && !allowed.has(norm)) {
        unknownVars.add(rawKey);
      }
    }

    if (unknownVars.size > 0) {
      warnings.push({
        severity: 'warning',
        code: 'unknown_variables',
        message: `Unknown template variable(s): ${Array.from(unknownVars)
          .map((v) => `{{${v}}}`)
          .join(', ')} (not found in the selected email list columns).`,
      });
    }
  }

  // 2. ALL-CAPS subject check
  const subjectLetters = params.subject.replace(/[^a-zA-Z]/g, '');
  if (subjectLetters.length >= 8) {
    const upperCount = subjectLetters.replace(/[^A-Z]/g, '').length;
    if (upperCount / subjectLetters.length >= 0.7) {
      warnings.push({
        severity: 'warning',
        code: 'all_caps_subject',
        message: 'Subject is mostly UPPERCASE, which often triggers spam filters.',
      });
    }
  }

  // 3. Excessive punctuation / spam trigger phrases
  if (/!{3,}|\${3,}/.test(params.subject) || SPAM_TRIGGER_PATTERN.test(combined)) {
    warnings.push({
      severity: 'warning',
      code: 'spam_triggers',
      message:
        'Detected common spam-trigger phrasing or excessive punctuation (e.g. "100% FREE", "ACT NOW", "!!!").',
    });
  }

  // 4. URL shorteners or many links
  const urls = combined.match(/https?:\/\/[^\s<>"')\]]+/gi) ?? [];
  if (SHORTENER_PATTERN.test(combined)) {
    warnings.push({
      severity: 'warning',
      code: 'url_shortener',
      message:
        'Avoid URL shorteners (bit.ly, tinyurl, etc.) in bulk emails—use your full domain URL instead.',
    });
  } else if (new Set(urls).size > 5) {
    warnings.push({
      severity: 'info',
      code: 'many_links',
      message: `Email contains ${new Set(urls).size} different URLs; keeping links concise improves inbox placement.`,
    });
  }

  // 5. Missing unsubscribe footer
  if (!params.includeUnsubscribe) {
    warnings.push({
      severity: 'warning',
      code: 'no_unsubscribe',
      message:
        'Unsubscribe / opt-out line is turned OFF. Bulk providers require an opt-out option.',
    });
  }

  // 6. Large total attachments
  const totalBytes = (params.attachments ?? []).reduce((s, a) => s + a.size, 0);
  if (totalBytes > 10 * 1024 * 1024) {
    warnings.push({
      severity: 'warning',
      code: 'large_attachments',
      message: `Total attachments exceed 10 MB (${(totalBytes / (1024 * 1024)).toFixed(1)} MB), which may bounce on SMTP servers.`,
    });
  }

  return warnings;
}
