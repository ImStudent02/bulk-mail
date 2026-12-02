import { AIMode } from '../../shared/types';
import { InternalAIConfig } from '../db';
import { htmlToPlainText, textToCleanHtml } from '../parsers/bodyParser';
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

function buildRewriteMessages(
  systemPrompt: string,
  subject: string,
  bodyText: string,
  protectedTokens: string[]
) {
  const tokenBlock =
    protectedTokens.length > 0
      ? `\nPROTECTED TOKENS (MUST appear verbatim):\n${protectedTokens.map((t) => `- ${t}`).join('\n')}`
      : '';

  const userPrompt = `Rewrite the email subject and body below so the wording is fresh and natural while preserving the exact core insight, offer, numbers, dates, and links.${tokenBlock}

Return ONLY valid JSON with keys "subject" and "body" (no markdown fences, no extra commentary).

Original Subject:
${subject}

Original Body:
${bodyText}`;

  return [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: userPrompt },
  ];
}

function parseJsonRewrite(rawContent: string): { subject: string; body: string } | null {
  const trimmed = rawContent.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  try {
    const parsed = JSON.parse(candidate) as Record<string, unknown>;
    if (typeof parsed.subject === 'string' && typeof parsed.body === 'string') {
      return { subject: parsed.subject.trim(), body: parsed.body.trim() };
    }
  } catch {
    const jsonMatch = candidate.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
        if (typeof parsed.subject === 'string' && typeof parsed.body === 'string') {
          return { subject: parsed.subject.trim(), body: parsed.body.trim() };
        }
      } catch {
        return null;
      }
    }
  }
  return null;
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
    const textSource = input.bodyText.trim() || htmlToPlainText(html);
    const text = resolveSpintax(textSource).trim();
    return {
      subject,
      bodyText: text,
      bodyHtml: html || textToCleanHtml(text),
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
    return (this.config.endpointUrl || 'http://localhost:11434').replace(/\/+$/, '');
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
    const baseText = input.bodyText.trim() || htmlToPlainText(input.bodyHtml);
    const messages = buildRewriteMessages(
      this.config.systemPrompt,
      input.subject,
      baseText,
      input.protectedTokens
    );

    const res = await fetch(`${this.baseUrl()}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(35000),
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
    const parsed = parseJsonRewrite(data.message?.content ?? '');
    if (!parsed) {
      throw new Error('Ollama response did not contain valid JSON {subject, body}');
    }

    const tokenCheck = verifyProtectedTokensIntact(
      `${parsed.subject}\n${parsed.body}`,
      input.protectedTokens
    );
    if (!tokenCheck.ok) {
      throw new Error(`AI dropped protected token(s): ${tokenCheck.missing.join(', ')}`);
    }

    return {
      subject: parsed.subject,
      bodyText: parsed.body,
      bodyHtml: textToCleanHtml(parsed.body),
      providerLabel: `ollama:${this.config.model}`,
      fallbackUsed: false,
    };
  }
}

export class OpenAICompatibleRewriteProvider implements AIRewriteProvider {
  public readonly mode: AIMode = 'openai_compatible';
  constructor(private readonly config: InternalAIConfig) {}

  private baseUrl(): string {
    return (this.config.endpointUrl || 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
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
      const models = (data.data ?? []).slice(0, 20).map((m) => m.id);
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
    const baseText = input.bodyText.trim() || htmlToPlainText(input.bodyHtml);
    const messages = buildRewriteMessages(
      this.config.systemPrompt,
      input.subject,
      baseText,
      input.protectedTokens
    );

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.config.apiKey) {
      headers.Authorization = `Bearer ${this.config.apiKey}`;
    }

    const res = await fetch(`${this.baseUrl()}/chat/completions`, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify({
        model: this.config.model || 'llama-3.3-70b-versatile',
        messages,
        temperature: this.config.temperature,
      }),
    });

    if (!res.ok) {
      throw new Error(`AI API error (${res.status}): ${await res.text()}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content ?? '';
    const parsed = parseJsonRewrite(content);
    if (!parsed) {
      throw new Error('AI response did not return valid JSON {subject, body}');
    }

    const tokenCheck = verifyProtectedTokensIntact(
      `${parsed.subject}\n${parsed.body}`,
      input.protectedTokens
    );
    if (!tokenCheck.ok) {
      throw new Error(`AI dropped protected token(s): ${tokenCheck.missing.join(', ')}`);
    }

    return {
      subject: parsed.subject,
      bodyText: parsed.body,
      bodyHtml: textToCleanHtml(parsed.body),
      providerLabel: `${this.config.providerName || 'openai-compatible'}:${this.config.model}`,
      fallbackUsed: false,
    };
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
    case 'none':
    default:
      return new NoneRewriteProvider();
  }
}

export async function prepareEmailContent(params: {
  subjectTemplate: string;
  bodyHtmlTemplate: string;
  bodyTextTemplate: string;
  variables: Record<string, string>;
  recipientEmail: string;
  protectedTokens: string[];
  aiMode: AIMode;
  aiConfig: InternalAIConfig;
  includeUnsubscribe: boolean;
  unsubscribeBaseUrl?: string;
}): Promise<RewriteOutput> {
  const vars = { email: params.recipientEmail, ...params.variables };

  const interpolatedSubject = interpolateVariables(params.subjectTemplate, vars);
  const interpolatedHtml = interpolateVariables(params.bodyHtmlTemplate, vars);
  const interpolatedText =
    interpolateVariables(params.bodyTextTemplate, vars) ||
    htmlToPlainText(interpolatedHtml);

  const effectiveTokens = collectProtectedTokens(
    interpolatedSubject,
    interpolatedText,
    params.protectedTokens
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
