/**
 * Interpolates {{key}} or {{key|fallback}} variables into a template string.
 */
export function interpolateVariables(
  template: string,
  variables: Record<string, string>
): string {
  if (!template) return '';

  const lowerMap = new Map<string, string>();
  for (const [k, v] of Object.entries(variables)) {
    lowerMap.set(k.toLowerCase(), v);
    lowerMap.set(
      k
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, ''),
      v
    );
  }

  return template.replace(/\{\{\s*([^}|]+?)(?:\|([^}]*))?\s*\}\}/g, (_full, rawKey, fallback) => {
    const key = String(rawKey).trim();
    const direct = variables[key];
    if (direct !== undefined && direct !== '') return direct;

    const normalized = key
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const ci = lowerMap.get(key.toLowerCase()) ?? lowerMap.get(normalized);
    if (ci !== undefined && ci !== '') return ci;

    return fallback !== undefined ? String(fallback) : '';
  });
}

/**
 * Resolves single-brace spintax like {Hi|Hello|Hey} including nested groups,
 * while leaving CSS blocks (e.g. { margin: 0; }) untouched unless they contain '|'.
 */
export function resolveSpintax(input: string, rng: () => number = Math.random): string {
  if (!input) return '';
  let current = input;
  // Iteratively resolve innermost {a|b|c} blocks (ignoring double-braces)
  const innerPattern = /(?<!\{)\{([^{}]*\|[^{}]*)\}(?!\})/g;
  for (let pass = 0; pass < 10; pass++) {
    let changed = false;
    current = current.replace(innerPattern, (_match, optionsStr: string) => {
      changed = true;
      const options = optionsStr.split('|');
      const idx = Math.floor(rng() * options.length);
      return options[idx] ?? options[0] ?? '';
    });
    if (!changed) break;
  }
  return current;
}

export function extractUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s<>"')\]]+/gi);
  if (!matches) return [];
  return Array.from(new Set(matches.map((u) => u.replace(/[.,;!?]+$/, ''))));
}

export function collectProtectedTokens(
  subject: string,
  bodyText: string,
  explicitTokens: string[],
  bodyHtml = ''
): string[] {
  const tokens = new Set<string>();
  for (const t of explicitTokens) {
    const trimmed = t.trim();
    if (trimmed) tokens.add(trimmed);
  }
  for (const url of extractUrls(`${subject}\n${bodyText}\n${bodyHtml}`)) {
    tokens.add(url);
  }
  return Array.from(tokens);
}

export function verifyProtectedTokensIntact(
  combinedOutput: string,
  protectedTokens: string[]
): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  for (const token of protectedTokens) {
    if (!combinedOutput.includes(token)) {
      missing.push(token);
    }
  }
  return { ok: missing.length === 0, missing };
}

export function appendUnsubscribeFooter(
  html: string,
  text: string,
  recipientEmail: string,
  unsubscribeBaseUrl?: string
): { html: string; text: string } {
  const link = unsubscribeBaseUrl
    ? `${unsubscribeBaseUrl.replace(/\/$/, '')}/api/unsubscribe?email=${encodeURIComponent(recipientEmail)}`
    : null;

  const textFooter = link
    ? `\n\n---\nDon't want to receive these updates? Unsubscribe here: ${link} or reply with UNSUBSCRIBE.`
    : `\n\n---\nIf you prefer not to receive future updates, simply reply with UNSUBSCRIBE.`;

  const htmlFooter = link
    ? `<hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0 12px 0;" /><p style="font-size:12px;color:#64748b;margin:0;">Don't want to receive these updates? <a href="${link}" style="color:#475569;text-decoration:underline;">Unsubscribe</a> or reply with UNSUBSCRIBE.</p>`
    : `<hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0 12px 0;" /><p style="font-size:12px;color:#64748b;margin:0;">If you prefer not to receive future updates, simply reply with <strong>UNSUBSCRIBE</strong>.</p>`;

  return {
    text: `${text.trim()}${textFooter}`,
    html: `${html.trim()}\n${htmlFooter}`,
  };
}
