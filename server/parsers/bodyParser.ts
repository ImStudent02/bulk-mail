import mammoth from 'mammoth';
import { marked } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { BodySourceType, ParsedEmailBody } from '../../shared/types';

const ALLOWED_EMAIL_TAGS = [
  'a',
  'b',
  'blockquote',
  'br',
  'code',
  'div',
  'em',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'hr',
  'i',
  'img',
  'li',
  'ol',
  'p',
  'pre',
  'span',
  'strong',
  'table',
  'tbody',
  'td',
  'th',
  'thead',
  'tr',
  'u',
  'ul',
];

export function sanitizeEmailHtml(rawHtml: string): string {
  return sanitizeHtml(rawHtml, {
    allowedTags: ALLOWED_EMAIL_TAGS,
    allowedAttributes: {
      '*': ['style', 'class', 'align'],
      a: ['href', 'name', 'target', 'rel'],
      img: ['src', 'alt', 'width', 'height', 'style'],
      table: ['width', 'cellpadding', 'cellspacing', 'border', 'style', 'align'],
      td: ['width', 'colspan', 'rowspan', 'valign', 'align', 'style'],
      th: ['width', 'colspan', 'rowspan', 'valign', 'align', 'style'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'cid', 'data'],
  });
}

const AI_EXTRA_EMAIL_TAGS = [
  'center',
  'font',
  'small',
  'section',
  'header',
  'footer',
  'article',
  'main',
  'button',
];

export function sanitizeAiEmailHtml(rawHtml: string): string {
  return sanitizeHtml(rawHtml, {
    allowedTags: [...ALLOWED_EMAIL_TAGS, ...AI_EXTRA_EMAIL_TAGS],
    allowedAttributes: {
      '*': ['style', 'class', 'align', 'valign', 'bgcolor', 'color', 'dir'],
      a: ['href', 'name', 'target', 'rel', 'style', 'class'],
      img: ['src', 'alt', 'width', 'height', 'style', 'border'],
      table: ['width', 'cellpadding', 'cellspacing', 'border', 'style', 'align', 'bgcolor'],
      td: ['width', 'height', 'colspan', 'rowspan', 'valign', 'align', 'style', 'bgcolor'],
      th: ['width', 'height', 'colspan', 'rowspan', 'valign', 'align', 'style', 'bgcolor'],
      font: ['color', 'face', 'size'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'cid', 'data'],
    allowProtocolRelative: false,
  });
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function textToCleanHtml(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';
  const paragraphs = normalized.split(/\n{2,}/);
  return paragraphs
    .map((para) => {
      const lines = para
        .split('\n')
        .map((line) => escapeHtml(line))
        .join('<br />');
      return `<p style="margin: 0 0 14px 0; line-height: 1.6;">${lines}</p>`;
    })
    .join('\n');
}

export function htmlToPlainText(html: string): string {
  return html
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<a[^>]*href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gi, '$2 ($1)')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function extractTemplateVariables(text: string): string[] {
  const matches = text.matchAll(/\{\{\s*([a-zA-Z0-9_ .-]+?)\s*\}\}/g);
  const vars = new Set<string>();
  for (const m of matches) {
    if (m[1]) vars.add(m[1].trim());
  }
  return Array.from(vars);
}

function extractSubjectHeader(text: string): { subject: string; remainingText: string } {
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0) {
    const match = lines[0].match(/^Subject\s*:\s*(.+)$/i);
    if (match) {
      const remaining = lines.slice(1).join('\n').replace(/^\n+/, '');
      return { subject: match[1].trim(), remainingText: remaining };
    }
  }
  return { subject: '', remainingText: normalized };
}

export async function parseEmailBodyFile(
  buffer: Buffer,
  filename: string
): Promise<ParsedEmailBody> {
  const ext = filename.split('.').pop()?.toLowerCase() ?? 'txt';

  if (ext === 'docx') {
    const [htmlRes, textRes] = await Promise.all([
      mammoth.convertToHtml({ buffer }),
      mammoth.extractRawText({ buffer }),
    ]);
    const cleanHtml = sanitizeEmailHtml(htmlRes.value);
    const { subject, remainingText } = extractSubjectHeader(textRes.value);
    const bodyText = remainingText.trim() || htmlToPlainText(cleanHtml);
    return {
      suggestedSubject: subject,
      bodyHtml: cleanHtml || textToCleanHtml(bodyText),
      bodyText,
      sourceType: 'docx',
      sourceFilename: filename,
      detectedVariables: extractTemplateVariables(`${subject}\n${bodyText}`),
    };
  }

  if (ext === 'html' || ext === 'htm') {
    const raw = buffer.toString('utf8');
    const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const bodyMatch = raw.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const fragment = bodyMatch ? bodyMatch[1] : raw;
    const cleanHtml = sanitizeEmailHtml(fragment).trim();
    const bodyText = htmlToPlainText(cleanHtml);
    const suggestedSubject = titleMatch ? titleMatch[1].trim() : '';
    return {
      suggestedSubject,
      bodyHtml: cleanHtml,
      bodyText,
      sourceType: 'html',
      sourceFilename: filename,
      detectedVariables: extractTemplateVariables(`${suggestedSubject}\n${cleanHtml}`),
    };
  }

  if (ext === 'md' || ext === 'markdown') {
    const raw = buffer.toString('utf8');
    const { subject: headerSubj, remainingText } = extractSubjectHeader(raw);
    let suggestedSubject = headerSubj;
    if (!suggestedSubject) {
      const h1Match = remainingText.match(/^#\s+(.+)$/m);
      if (h1Match) suggestedSubject = h1Match[1].trim();
    }
    const renderedHtml = await marked.parse(remainingText, { async: true });
    const cleanHtml = sanitizeEmailHtml(renderedHtml).trim();
    const bodyText = htmlToPlainText(cleanHtml);
    return {
      suggestedSubject,
      bodyHtml: cleanHtml,
      bodyText,
      sourceType: 'md',
      sourceFilename: filename,
      detectedVariables: extractTemplateVariables(`${suggestedSubject}\n${remainingText}`),
    };
  }

  // Fallback for .txt and other text files
  const raw = buffer.toString('utf8');
  const { subject, remainingText } = extractSubjectHeader(raw);
  const bodyText = remainingText.trim();
  const bodyHtml = textToCleanHtml(bodyText);
  const sourceType: BodySourceType = 'txt';
  return {
    suggestedSubject: subject,
    bodyHtml,
    bodyText,
    sourceType,
    sourceFilename: filename,
    detectedVariables: extractTemplateVariables(`${subject}\n${bodyText}`),
  };
}
