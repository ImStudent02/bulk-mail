import crypto from 'node:crypto';
import { validateCampaignVariant } from '../../shared/contentLint';
import { AIMode, CampaignVariant } from '../../shared/types';
import { InternalAIConfig } from '../db';
import {
  htmlToPlainText,
  sanitizeAiEmailHtml,
  textToCleanHtml,
} from '../parsers/bodyParser';
import {
  appendUnsubscribeFooter,
  collectProtectedTokens,
  interpolateVariables,
  resolveSpintax,
  verifyProtectedTokensIntact,
} from './templateEngine';

export interface RewriteInput {
  subject: string;
  bodyText: string;
  bodyHtml: string;
  protectedTokens: string[];
  recipientEmail: string;
  variationHint?: string;
  avoidExamples?: string[];
  strictTokens?: boolean;
  signal?: AbortSignal;
}

export interface RewriteOutput {
  subject: string;
  bodyText: string;
  bodyHtml: string;
  providerLabel: string;
  fallbackUsed: boolean;
  note?: string;
}

export interface AIRewriteProvider {
  readonly mode: AIMode;
  rewrite(input: RewriteInput): Promise<RewriteOutput>;
  testConnection(): Promise<{ ok: boolean; message: string; models?: string[] }>;
}

interface HtmlMaskMap {
  dataUris: Array<{ token: string; value: string }>;
  styleBlocks: Array<{ token: string; value: string }>;
  svgBlocks: Array<{ token: string; value: string }>;
}

function maskHtmlHeavySegments(html: string): {
  maskedHtml: string;
  maskMap: HtmlMaskMap;
} {
  const styleBlocks: Array<{ token: string; value: string }> = [];
  const svgBlocks: Array<{ token: string; value: string }> = [];
  const dataUris: Array<{ token: string; value: string }> = [];

  let working = html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, (match) => {
    const token = `__BM_STYLE_${styleBlocks.length}__`;
    styleBlocks.push({ token, value: match });
    return token;
  });

  working = working.replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, (match) => {
    const token = `__BM_SVG_${svgBlocks.length}__`;
    svgBlocks.push({ token, value: match });
    return token;
  });

  working = working.replace(/data:[^"')\s<>]+/gi, (match) => {
    if (match.length < 64) return match;
    const token = `__BM_DATA_${dataUris.length}__`;
    dataUris.push({ token, value: match });
    return token;
  });

  return {
    maskedHtml: working,
    maskMap: { dataUris, styleBlocks, svgBlocks },
  };
}

function unmaskHtmlHeavySegments(html: string, maskMap: HtmlMaskMap): string {
  let restored = html;
  for (const entry of maskMap.dataUris) {
    restored = restored.split(entry.token).join(entry.value);
  }
  for (const entry of maskMap.svgBlocks) {
    restored = restored.split(entry.token).join(entry.value);
  }
  const missingStyles: string[] = [];
  for (const entry of maskMap.styleBlocks) {
    if (restored.includes(entry.token)) {
      restored = restored.split(entry.token).join(entry.value);
    } else {
      missingStyles.push(entry.value);
    }
  }
  if (missingStyles.length > 0) {
    restored = `${missingStyles.join('\n')}\n${restored}`;
  }
  return restored;
}

function buildRewriteMessages(params: {
  systemPrompt: string;
  subject: string;
  bodyText: string;
  bodyHtml: string;
  protectedTokens: string[];
  variationHint?: string;
  avoidExamples?: string[];
}) {
  const hasHtml = params.bodyHtml.trim().length > 0;
  const tokenBlock =
    params.protectedTokens.length > 0
      ? `\nPROTECTED TOKENS & PLACEHOLDERS (MUST appear verbatim):\n${params.protectedTokens.map((t) => `- ${t}`).join('\n')}`
      : '';

  const diversityBlock = params.variationHint
    ? `\nVariation Direction: ${params.variationHint}\nIMPORTANT: Meaningfully rephrase sentences, openings, and transitions so this reads fresh rather than copying the original word-for-word.`
    : '';

  const avoidBlock =
    params.avoidExamples && params.avoidExamples.length > 0
      ? `\nPreviously written variants (do NOT repeat these openings/phrasings):\n${params.avoidExamples.map((ex, i) => `${i + 1}. ${ex}`).join('\n')}`
      : '';

  const userPrompt = hasHtml
    ? `Rewrite the email subject and visible human-readable copy inside the HTML body below so the wording reads fresh and natural while preserving the exact core insight, offer, numbers, dates, template {{variables}}, links (href), images (src), inline styles, classes, and HTML layout structure.${tokenBlock}${diversityBlock}${avoidBlock}

Rules for HTML rewriting:
- Keep ALL HTML tags, attributes, href/src URLs, inline styles, layout tables, and {{variables}} intact; only rephrase the visible copy (headings, paragraphs, list items, link/button labels).
- Keep any asset/style placeholder tokens (__BM_STYLE_...__, __BM_SVG_...__, __BM_DATA_...__) verbatim in place.
- Return ONLY valid JSON with keys "subject" and "bodyHtml" (no markdown fences, no extra commentary; properly escape double quotes inside JSON strings).

Original Subject:
${params.subject}

Original HTML Body:
${params.bodyHtml}`
    : `Rewrite the email subject and body below so the wording is fresh and natural while preserving the exact core insight, offer, numbers, dates, template {{variables}}, and links.${tokenBlock}${diversityBlock}${avoidBlock}

Return ONLY valid JSON with keys "subject" and "body" (no markdown fences, no extra commentary).

Original Subject:
${params.subject}

Original Body:
${params.bodyText}`;

  return [
    { role: 'system', content: params.systemPrompt },
    { role: 'user', content: userPrompt },
  ];
}

function extractLooseJsonRewrite(
  candidate: string,
  expectHtml: boolean
): { subject: string; body: string; bodyHtml: string } | null {
  const subjectMatch = candidate.match(/"subject"\s*:\s*"((?:\\.|[^"\\])*)"/i);
  if (!subjectMatch) return null;

  let subject: string;
  try {
    subject = JSON.parse(`"${subjectMatch[1]}"`).trim();
  } catch {
    subject = subjectMatch[1].replace(/\\"/g, '"').trim();
  }

  const keyPattern = expectHtml
    ? /"(?:bodyHtml|body_html|html|body)"\s*:\s*"([\s\S]*)"\s*\}?\s*$/i
    : /"(?:body|bodyText|body_text)"\s*:\s*"([\s\S]*)"\s*\}?\s*$/i;
  const bodyMatch = candidate.match(keyPattern);
  if (!bodyMatch) return null;

  const rawBody = bodyMatch[1]
    .replace(/\\"/g, '"')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '')
    .replace(/\\t/g, '\t')
    .replace(/\\\\/g, '\\')
    .trim();

  if (!rawBody) return null;
  if (expectHtml) {
    return {
      subject,
      bodyHtml: rawBody,
      body: htmlToPlainText(rawBody),
    };
  }
  return {
    subject,
    body: rawBody,
    bodyHtml: '',
  };
}

function parseJsonRewrite(
  rawContent: string,
  expectHtml = false
): { subject: string; body: string; bodyHtml: string } | null {
  const withoutThink = rawContent
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  const trimmed = withoutThink || rawContent.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  const mapParsed = (
    parsed: Record<string, unknown>
  ): { subject: string; body: string; bodyHtml: string } | null => {
    if (typeof parsed.subject !== 'string') return null;
    const subject = parsed.subject.trim();
    if (expectHtml) {
      const htmlField =
        typeof parsed.bodyHtml === 'string'
          ? parsed.bodyHtml
          : typeof parsed.html === 'string'
            ? parsed.html
            : typeof parsed.body_html === 'string'
              ? parsed.body_html
              : typeof parsed.body === 'string'
                ? parsed.body
                : null;
      if (!htmlField || !htmlField.trim()) return null;
      const bodyHtml = htmlField.trim();
      const bodyText =
        typeof parsed.bodyText === 'string' && parsed.bodyText.trim()
          ? parsed.bodyText.trim()
          : htmlToPlainText(bodyHtml);
      return { subject, body: bodyText, bodyHtml };
    }
    const textField =
      typeof parsed.body === 'string'
        ? parsed.body
        : typeof parsed.bodyText === 'string'
          ? parsed.bodyText
          : null;
    if (textField === null) return null;
    return { subject, body: textField.trim(), bodyHtml: '' };
  };

  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    const mapped = mapParsed(parsed);
    if (mapped) return mapped;
  } catch {
    const jsonMatch = candidate.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
        const mapped = mapParsed(parsed);
        if (mapped) return mapped;
      } catch {
        return extractLooseJsonRewrite(jsonMatch[0], expectHtml);
      }
    }
  }
  return extractLooseJsonRewrite(candidate, expectHtml);
}

function finalizeLlmRewrite(params: {
  rawContent: string;
  hasHtml: boolean;
  maskMap: HtmlMaskMap | null;
  protectedTokens: string[];
  strictTokens: boolean;
  providerLabel: string;
  errorLabel: string;
}): RewriteOutput {
  const parsed = parseJsonRewrite(params.rawContent, params.hasHtml);
  if (!parsed) {
    throw new Error(
      params.hasHtml
        ? `${params.errorLabel} did not return valid JSON {subject, bodyHtml}`
        : `${params.errorLabel} did not return valid JSON {subject, body}`
    );
  }

  let finalHtml: string;
  let finalText: string;

  if (params.hasHtml) {
    const rawHtmlCandidate = parsed.bodyHtml.trim();
    const looksLikeHtml = /<[a-z][\s\S]*>/i.test(rawHtmlCandidate);
    const sanitized = looksLikeHtml
      ? sanitizeAiEmailHtml(rawHtmlCandidate).trim()
      : textToCleanHtml(rawHtmlCandidate);
    finalHtml = params.maskMap
      ? unmaskHtmlHeavySegments(sanitized, params.maskMap).trim()
      : sanitized;
    finalText = htmlToPlainText(finalHtml) || parsed.body;
  } else {
    finalText = parsed.body;
    finalHtml = textToCleanHtml(parsed.body);
  }

  if (params.strictTokens) {
    const tokenCheck = verifyProtectedTokensIntact(
      `${parsed.subject}\n${finalText}\n${finalHtml}`,
      params.protectedTokens
    );
    if (!tokenCheck.ok) {
      throw new Error(`AI dropped protected token(s): ${tokenCheck.missing.join(', ')}`);
    }
  }

  return {
    subject: parsed.subject,
    bodyText: finalText,
    bodyHtml: finalHtml,
    providerLabel: params.providerLabel,
    fallbackUsed: false,
  };
}

export class NoneRewriteProvider implements AIRewriteProvider {
  public readonly mode: AIMode = 'none';

  async rewrite(input: RewriteInput): Promise<RewriteOutput> {
    const text = input.bodyText.trim() || htmlToPlainText(input.bodyHtml);
    const html = input.bodyHtml.trim() || textToCleanHtml(text);
    return {
      subject: input.subject.trim(),
      bodyText: text,
      bodyHtml: html,
      providerLabel: 'none',
      fallbackUsed: false,
    };
  }

  async testConnection() {
    return { ok: true, message: 'Template-only mode is active (no AI required).' };
  }
}

export class SpintaxRewriteProvider implements AIRewriteProvider {
  public readonly mode: AIMode = 'spintax';

  async rewrite(input: RewriteInput): Promise<RewriteOutput> {
    const subject = resolveSpintax(input.subject).trim();
    const html = resolveSpintax(input.bodyHtml).trim();
    const htmlHasSpintax = /(?<!\{)\{[^{}]*\|[^{}]*\}(?!\})/.test(input.bodyHtml);
    const textSource =
      html && (htmlHasSpintax || !input.bodyText.trim())
        ? htmlToPlainText(html)
        : resolveSpintax(input.bodyText).trim();
    return {
      subject,
      bodyText: textSource.trim(),
      bodyHtml: html || textToCleanHtml(textSource),
      providerLabel: 'spintax',
      fallbackUsed: false,
    };
  }

  async testConnection() {
    return {
      ok: true,
      message: 'Built-in Spintax engine ready ({Option A|Option B} works offline).',
    };
  }
}

export class OllamaRewriteProvider implements AIRewriteProvider {
  public readonly mode: AIMode = 'ollama';
  constructor(private readonly config: InternalAIConfig) {}

  private baseUrl(): string {
    return (this.config.endpointUrl || 'http://localhost:11434')
      .trim()
      .replace(/\/+$/, '')
      .replace(/\/api\/(chat|generate)$/i, '');
  }

  async testConnection() {
    try {
      const res = await fetch(`${this.baseUrl()}/api/tags`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        return { ok: false, message: `Ollama returned HTTP ${res.status}` };
      }
      const data = (await res.json()) as { models?: Array<{ name: string }> };
      const models = (data.models ?? []).map((m) => m.name);
      return {
        ok: true,
        models,
        message:
          models.length > 0
            ? `Connected to Ollama (${models.length} local model${models.length === 1 ? '' : 's'} found).`
            : 'Connected to Ollama, but no models are pulled yet (run e.g. `ollama pull llama3.2:3b`).',
      };
    } catch (err) {
      return {
        ok: false,
        message: `Cannot reach Ollama at ${this.baseUrl()}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async rewrite(input: RewriteInput): Promise<RewriteOutput> {
    const hasHtml = input.bodyHtml.trim().length > 0;
    const masked = hasHtml ? maskHtmlHeavySegments(input.bodyHtml.trim()) : null;
    const baseText = input.bodyText.trim() || htmlToPlainText(input.bodyHtml);
    const messages = buildRewriteMessages({
      systemPrompt: this.config.systemPrompt,
      subject: input.subject,
      bodyText: baseText,
      bodyHtml: masked?.maskedHtml ?? '',
      protectedTokens: input.protectedTokens,
      variationHint: input.variationHint,
      avoidExamples: input.avoidExamples,
    });

    const signal = input.signal
      ? AbortSignal.any([AbortSignal.timeout(120000), input.signal])
      : AbortSignal.timeout(120000);

    const res = await fetch(`${this.baseUrl()}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        model: this.config.model || 'llama3.2:3b',
        messages,
        stream: false,
        format: 'json',
        options: { temperature: this.config.temperature },
      }),
    });

    if (!res.ok) {
      throw new Error(`Ollama API error (${res.status}): ${await res.text()}`);
    }

    const data = (await res.json()) as { message?: { content?: string } };
    return finalizeLlmRewrite({
      rawContent: data.message?.content ?? '',
      hasHtml,
      maskMap: masked?.maskMap ?? null,
      protectedTokens: input.protectedTokens,
      strictTokens: input.strictTokens !== false,
      providerLabel: `ollama:${this.config.model}`,
      errorLabel: 'Ollama response',
    });
  }
}

export class OpenAICompatibleRewriteProvider implements AIRewriteProvider {
  public readonly mode: AIMode = 'openai_compatible';
  constructor(private readonly config: InternalAIConfig) {}

  private baseUrl(): string {
    return (this.config.endpointUrl || 'https://api.groq.com/openai/v1')
      .trim()
      .replace(/\/+$/, '')
      .replace(/\/chat\/completions$/i, '');
  }

  async testConnection() {
    try {
      const headers: Record<string, string> = {};
      if (this.config.apiKey) {
        headers.Authorization = `Bearer ${this.config.apiKey}`;
      }
      const res = await fetch(`${this.baseUrl()}/models`, {
        headers,
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) {
        return { ok: false, message: `Provider returned HTTP ${res.status}` };
      }
      const data = (await res.json()) as { data?: Array<{ id: string }> };
      const models = (data.data ?? []).slice(0, 50).map((m) => m.id);
      return {
        ok: true,
        models,
        message: `Connected to ${this.config.providerName || 'OpenAI-compatible endpoint'}!`,
      };
    } catch (err) {
      return {
        ok: false,
        message: `Connection failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async rewrite(input: RewriteInput): Promise<RewriteOutput> {
    const hasHtml = input.bodyHtml.trim().length > 0;
    const masked = hasHtml ? maskHtmlHeavySegments(input.bodyHtml.trim()) : null;
    const baseText = input.bodyText.trim() || htmlToPlainText(input.bodyHtml);
    const messages = buildRewriteMessages({
      systemPrompt: this.config.systemPrompt,
      subject: input.subject,
      bodyText: baseText,
      bodyHtml: masked?.maskedHtml ?? '',
      protectedTokens: input.protectedTokens,
      variationHint: input.variationHint,
      avoidExamples: input.avoidExamples,
    });

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.config.apiKey) {
      headers.Authorization = `Bearer ${this.config.apiKey}`;
    }

    const modelName = this.config.model || 'llama-3.3-70b-versatile';
    const baseUrl = this.baseUrl();
    const isNvidia = /integrate\.api\.nvidia\.com/i.test(baseUrl);

    const basePayload: Record<string, unknown> = {
      model: modelName,
      messages,
      temperature: this.config.temperature,
    };

    if (isNvidia) {
      basePayload.max_tokens = hasHtml ? 4096 : 2048;
      if (/mistral-large-4/i.test(modelName)) {
        // Without explicit low reasoning effort, Mistral Large 4 defaults to heavy reasoning (>120s)
        basePayload.reasoning_effort = 'low';
      } else if (/nemotron.*(lightning|ultra|nano)/i.test(modelName)) {
        basePayload.chat_template_kwargs = { enable_thinking: false };
      }
    }

    const postCompletion = (payload: Record<string, unknown>) =>
      fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        signal: input.signal
          ? AbortSignal.any([AbortSignal.timeout(120000), input.signal])
          : AbortSignal.timeout(120000),
        body: JSON.stringify(payload),
      });

    let res = await postCompletion(basePayload);
    if (
      res.status === 400 &&
      isNvidia &&
      (basePayload.reasoning_effort !== undefined ||
        basePayload.chat_template_kwargs !== undefined)
    ) {
      // Fallback cleanly if an updated NVIDIA NIM model does not accept extra reasoning flags
      res = await postCompletion({
        model: modelName,
        messages,
        temperature: this.config.temperature,
        max_tokens: hasHtml ? 4096 : 2048,
      });
    }

    if (!res.ok) {
      throw new Error(`AI API error (${res.status}): ${await res.text()}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content ?? '';
    return finalizeLlmRewrite({
      rawContent: content,
      hasHtml,
      maskMap: masked?.maskMap ?? null,
      protectedTokens: input.protectedTokens,
      strictTokens: input.strictTokens !== false,
      providerLabel: `${this.config.providerName || 'openai-compatible'}:${this.config.model}`,
      errorLabel: 'AI response',
    });
  }
}

export function createAIProvider(mode: AIMode, config: InternalAIConfig): AIRewriteProvider {
  switch (mode) {
    case 'spintax':
      return new SpintaxRewriteProvider();
    case 'ollama':
      return new OllamaRewriteProvider(config);
    case 'openai_compatible':
      return new OpenAICompatibleRewriteProvider(config);
    case 'variant_pool':
    case 'none':
    default:
      return new NoneRewriteProvider();
  }
}

const VARIATION_ANGLES = [
  'Warm conversational opening with a friendly, approachable voice',
  'Concise & direct value-first structure in crisp sentences',
  'Gentle curiosity or question hook leading smoothly into the offer',
  'Helpful colleague reminder tone with natural transitions',
  'Benefit-forward framing highlighting what the reader gains right away',
  'Brief executive note — polite, polished, minimal fluff',
  'Relaxed everyday tone with fresh opening and sign-off wording',
  'Community/insider update phrasing keeping the core message tight',
];

function extractRawPlaceholders(text: string): string[] {
  const matches = text.match(/\{\{[^}]+\}\}/g);
  return matches ? Array.from(new Set(matches)) : [];
}

function normalizeCompare(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

export async function generateVariantPool(params: {
  subjectTemplate: string;
  bodyHtmlTemplate: string;
  bodyTextTemplate: string;
  protectedTokens: string[];
  availableColumns?: string[];
  aiConfig: InternalAIConfig;
  generatorMode?: 'spintax' | 'ollama' | 'openai_compatible';
  count: number;
  signal?: AbortSignal;
  onVariant?: (
    variant: CampaignVariant,
    current: number,
    total: number
  ) => void | Promise<void>;
}): Promise<CampaignVariant[]> {
  const targetCount = Math.min(20, Math.max(1, Math.round(params.count || 5)));
  const effectiveMode =
    params.generatorMode ??
    (params.aiConfig.mode === 'ollama' ||
    params.aiConfig.mode === 'openai_compatible' ||
    params.aiConfig.mode === 'spintax'
      ? params.aiConfig.mode
      : null);

  if (!effectiveMode) {
    throw new Error(
      'No AI provider or Spintax configured. Connect Local llama.cpp, Ollama, or an OpenAI-Compatible API in AI & LAN Setup first (or add manual variants).'
    );
  }

  const baseHtml = params.bodyHtmlTemplate.trim();
  const hasHtml = baseHtml.length > 0;
  const baseText = hasHtml
    ? htmlToPlainText(baseHtml) || params.bodyTextTemplate.trim()
    : params.bodyTextTemplate.trim();
  const baseSubject = params.subjectTemplate.trim();

  if (!baseSubject || (!baseText && !baseHtml)) {
    throw new Error('Write or upload a Subject and Email Body before generating variants.');
  }

  const placeholders = extractRawPlaceholders(`${baseSubject}\n${baseText}\n${baseHtml}`);
  const promptProtectedTokens = Array.from(
    new Set([
      ...collectProtectedTokens(baseSubject, baseText, params.protectedTokens, baseHtml),
      ...placeholders,
    ])
  );

  const provider = createAIProvider(effectiveMode, params.aiConfig);
  const variants: CampaignVariant[] = [];
  const seenSignatures = new Set<string>([
    normalizeCompare(`${baseSubject}\n${baseText}`),
  ]);
  const avoidExamples: string[] = [];

  for (let i = 0; i < targetCount; i++) {
    if (params.signal?.aborted) break;

    let bestRewrite: RewriteOutput | null = null;
    let bestWarnings: string[] = [];
    let lastAttemptError: unknown = null;
    const maxAttempts = effectiveMode === 'spintax' ? 4 : 2;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (params.signal?.aborted) break;
      const angle = VARIATION_ANGLES[(i + attempt) % VARIATION_ANGLES.length];
      try {
        const rewrite = await provider.rewrite({
          subject: baseSubject,
          bodyText: baseText,
          bodyHtml: baseHtml,
          protectedTokens: promptProtectedTokens,
          recipientEmail: 'variant@pool',
          variationHint:
            effectiveMode === 'spintax'
              ? undefined
              : `${angle} (Variant ${i + 1} of ${targetCount})`,
          avoidExamples: effectiveMode === 'spintax' ? undefined : avoidExamples.slice(-5),
          strictTokens: false,
          signal: params.signal,
        });

        const sig = normalizeCompare(`${rewrite.subject}\n${rewrite.bodyText}`);
        const warnings = validateCampaignVariant({
          variantSubject: rewrite.subject,
          variantBodyText: rewrite.bodyText,
          variantBodyHtml: rewrite.bodyHtml,
          baseSubject,
          baseBodyText: baseText,
          baseBodyHtml: baseHtml,
          protectedTokens: params.protectedTokens,
          availableColumns: params.availableColumns,
        });

        bestRewrite = rewrite;
        bestWarnings = warnings;
        lastAttemptError = null;

        const isDuplicate = seenSignatures.has(sig);
        if (!isDuplicate && warnings.length === 0) {
          break;
        }
      } catch (err) {
        if (params.signal?.aborted) {
          break;
        }
        lastAttemptError = err;
      }
    }

    if (params.signal?.aborted) break;
    if (!bestRewrite) {
      if (lastAttemptError) throw lastAttemptError;
      continue;
    }

    const finalSig = normalizeCompare(`${bestRewrite.subject}\n${bestRewrite.bodyText}`);
    if (seenSignatures.has(finalSig)) {
      if (effectiveMode === 'spintax') {
        // Spintax combinations may be exhausted cleanly
        continue;
      }
      bestWarnings = [
        ...bestWarnings,
        'Identical to the base message or another variant — edit or delete before approving.',
      ];
    } else {
      seenSignatures.add(finalSig);
    }

    avoidExamples.push(
      `Subject: "${bestRewrite.subject}" | Opening: "${bestRewrite.bodyText.slice(0, 90).replace(/\s+/g, ' ')}"`
    );

    const variant: CampaignVariant = {
      id: crypto.randomUUID(),
      subject: bestRewrite.subject,
      bodyText: bestRewrite.bodyText,
      bodyHtml: hasHtml ? bestRewrite.bodyHtml : '',
      approved: bestWarnings.length === 0,
      source: bestRewrite.providerLabel,
      validationWarnings: bestWarnings,
      createdAt: new Date().toISOString(),
    };
    variants.push(variant);
    await params.onVariant?.(variant, variants.length, targetCount);
  }

  return variants;
}

export async function prepareEmailContent(params: {
  subjectTemplate: string;
  bodyHtmlTemplate: string;
  bodyTextTemplate: string;
  variables: Record<string, string>;
  recipientEmail: string;
  protectedTokens: string[];
  variants?: CampaignVariant[];
  aiMode: AIMode;
  aiConfig: InternalAIConfig;
  includeUnsubscribe: boolean;
  unsubscribeBaseUrl?: string;
  rng?: () => number;
}): Promise<RewriteOutput> {
  const vars = { email: params.recipientEmail, ...params.variables };

  if (params.aiMode === 'variant_pool') {
    const approved = (params.variants ?? []).filter(
      (v) =>
        v.approved &&
        (v.subject.trim() !== '' ||
          v.bodyText.trim() !== '' ||
          v.bodyHtml.trim() !== '')
    );

    let output: RewriteOutput;
    if (approved.length > 0) {
      const rand = params.rng ?? Math.random;
      const idx = Math.min(
        approved.length - 1,
        Math.max(0, Math.floor(rand() * approved.length))
      );
      const chosen = approved[idx];
      const subj = resolveSpintax(
        interpolateVariables(chosen.subject, vars),
        params.rng
      ).trim();
      const text = resolveSpintax(
        interpolateVariables(chosen.bodyText, vars),
        params.rng
      ).trim();
      const htmlResolved = resolveSpintax(
        interpolateVariables(chosen.bodyHtml, vars),
        params.rng
      ).trim();
      const finalText = text || htmlToPlainText(htmlResolved);
      output = {
        subject: subj,
        bodyText: finalText,
        bodyHtml: htmlResolved || textToCleanHtml(finalText),
        providerLabel: `variant-pool:#${idx + 1}/${approved.length} (${chosen.source || 'pool'})`,
        fallbackUsed: false,
      };
    } else {
      if (!params.aiConfig.fallbackToTemplate) {
        throw new Error('No approved variants found in campaign pool.');
      }
      const fallbackSubj = resolveSpintax(
        interpolateVariables(params.subjectTemplate, vars),
        params.rng
      ).trim();
      const fallbackHtml = resolveSpintax(
        interpolateVariables(params.bodyHtmlTemplate, vars),
        params.rng
      ).trim();
      const fallbackText =
        resolveSpintax(
          interpolateVariables(params.bodyTextTemplate, vars),
          params.rng
        ).trim() || htmlToPlainText(fallbackHtml);
      output = {
        subject: fallbackSubj,
        bodyText: fallbackText,
        bodyHtml: fallbackHtml || textToCleanHtml(fallbackText),
        providerLabel: 'fallback(variant_pool->template)',
        fallbackUsed: true,
        note: 'No approved variants in pool; used base template.',
      };
    }

    if (params.includeUnsubscribe) {
      const withFooter = appendUnsubscribeFooter(
        output.bodyHtml,
        output.bodyText,
        params.recipientEmail,
        params.unsubscribeBaseUrl
      );
      output.bodyHtml = withFooter.html;
      output.bodyText = withFooter.text;
    }

    return output;
  }

  const interpolatedSubject = interpolateVariables(params.subjectTemplate, vars);
  const interpolatedHtml = interpolateVariables(params.bodyHtmlTemplate, vars);
  const interpolatedText =
    interpolateVariables(params.bodyTextTemplate, vars) ||
    htmlToPlainText(interpolatedHtml);

  const effectiveTokens = collectProtectedTokens(
    interpolatedSubject,
    interpolatedText,
    params.protectedTokens,
    interpolatedHtml
  );

  const provider = createAIProvider(params.aiMode, params.aiConfig);
  let output: RewriteOutput;

  try {
    output = await provider.rewrite({
      subject: interpolatedSubject,
      bodyText: interpolatedText,
      bodyHtml: interpolatedHtml,
      protectedTokens: effectiveTokens,
      recipientEmail: params.recipientEmail,
    });
  } catch (err) {
    if (!params.aiConfig.fallbackToTemplate) {
      throw err;
    }
    const fallbackProvider = new SpintaxRewriteProvider();
    const fb = await fallbackProvider.rewrite({
      subject: interpolatedSubject,
      bodyText: interpolatedText,
      bodyHtml: interpolatedHtml,
      protectedTokens: effectiveTokens,
      recipientEmail: params.recipientEmail,
    });
    output = {
      ...fb,
      providerLabel: `fallback(${params.aiMode}->template)`,
      fallbackUsed: true,
      note: err instanceof Error ? err.message : String(err),
    };
  }

  if (params.includeUnsubscribe) {
    const withFooter = appendUnsubscribeFooter(
      output.bodyHtml,
      output.bodyText,
      params.recipientEmail,
      params.unsubscribeBaseUrl
    );
    output.bodyHtml = withFooter.html;
    output.bodyText = withFooter.text;
  }

  return output;
}
