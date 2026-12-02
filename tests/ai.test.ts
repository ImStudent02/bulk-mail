import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LocalLlamaManager } from '../server/ai/llamaManager';
import { generateVariantPool, prepareEmailContent } from '../server/ai/providers';
import {
  interpolateVariables,
  resolveSpintax,
  verifyProtectedTokensIntact,
} from '../server/ai/templateEngine';
import type { InternalAIConfig } from '../server/db';
import { validateCampaignVariant } from '../shared/contentLint';

const baseConfig: InternalAIConfig = {
  mode: 'none',
  providerName: 'Off',
  endpointUrl: 'http://localhost:11434',
  model: 'llama3.2:3b',
  apiKey: '',
  hasApiKey: false,
  systemPrompt: 'Rewrite preserving meaning.',
  temperature: 0.7,
  fallbackToTemplate: true,
};

test('interpolates variables with fallbacks and resolves nested spintax safely', () => {
  const out = interpolateVariables('Hi {{first_name|friend}} from {{Company}}!', {
    Company: 'Acme',
  });
  assert.equal(out, 'Hi friend from Acme!');

  const spun = resolveSpintax('{Hi {there|pal}|Hello} {{name}}', () => 0);
  assert.equal(spun, 'Hi there {{name}}');

  // CSS blocks without | must stay untouched
  const css = resolveSpintax('p { color: red; }');
  assert.equal(css, 'p { color: red; }');
});

test('verifies protected tokens and falls back cleanly if AI drops a link/promo code', async () => {
  const check = verifyProtectedTokensIntact('Use SAVE20 at https://shop.test', [
    'SAVE20',
    'https://shop.test',
  ]);
  assert.equal(check.ok, true);

  // Mock Ollama server that drops SAVE20 on first test
  const server = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        message: {
          content: JSON.stringify({
            subject: 'Updated subject',
            body: 'Check out our store at https://shop.test today!',
          }),
        },
      })
    );
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  try {
    const result = await prepareEmailContent({
      subjectTemplate: 'Offer for {{name|friend}}',
      bodyHtmlTemplate: '',
      bodyTextTemplate: 'Hi {{name|friend}}, use SAVE20 at https://shop.test.',
      variables: { name: 'Sam' },
      recipientEmail: 'sam@example.com',
      protectedTokens: ['SAVE20'],
      aiMode: 'ollama',
      aiConfig: {
        ...baseConfig,
        mode: 'ollama',
        endpointUrl: `http://127.0.0.1:${addr.port}`,
      },
      includeUnsubscribe: true,
    });

    // Because AI dropped SAVE20, fallback must keep SAVE20 intact!
    assert.equal(result.fallbackUsed, true);
    assert.ok(result.bodyText.includes('SAVE20'));
    assert.ok(result.bodyText.includes('UNSUBSCRIBE'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('validates and generates variant pool with mock OpenAI-compatible server and picks random approved variants', async () => {
  const cleanWarnings = validateCampaignVariant({
    variantSubject: 'Special invite for {{name}}',
    variantBodyText: 'Hello {{name|friend}}, use SAVE20 at https://shop.test today.',
    baseSubject: 'Offer for {{name|friend}}',
    baseBodyText: 'Hi {{name|there}}, claim SAVE20 at https://shop.test.',
    protectedTokens: ['SAVE20'],
  });
  assert.equal(cleanWarnings.length, 0);

  const badWarnings = validateCampaignVariant({
    variantSubject: 'Big promo',
    variantBodyText: 'Check out our store today.',
    baseSubject: 'Offer for {{name|friend}}',
    baseBodyText: 'Hi {{name|there}}, claim SAVE20 at https://shop.test.',
    protectedTokens: ['SAVE20'],
  });
  assert.ok(badWarnings.some((w) => w.includes('{{name}}')));
  assert.ok(badWarnings.some((w) => w.includes('SAVE20')));

  let callIndex = 0;
  const server = http.createServer((_req, res) => {
    callIndex++;
    res.setHeader('Content-Type', 'application/json');
    if (callIndex === 1) {
      // Good variant keeping placeholders and tokens intact
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  subject: 'Spring deal for {{name|friend}}',
                  body: '{Hello|Hi} {{name|there}}, apply SAVE20 at https://shop.test now!',
                }),
              },
            },
          ],
        })
      );
      return;
    }
    // Second variant drops SAVE20 (retries once and flags needs review)
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                subject: 'Limited spring deal for {{name}}',
                body: 'Hey {{name}}, visit https://shop.test soon!',
              }),
            },
          },
        ],
      })
    );
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  try {
    const generated = await generateVariantPool({
      subjectTemplate: 'Offer for {{name|friend}}',
      bodyHtmlTemplate: '',
      bodyTextTemplate: 'Hi {{name|there}}, claim SAVE20 at https://shop.test.',
      protectedTokens: ['SAVE20'],
      aiConfig: {
        ...baseConfig,
        mode: 'openai_compatible',
        providerName: 'Local llama.cpp',
        endpointUrl: `http://127.0.0.1:${addr.port}/v1`,
        model: 'Qwen3-4B',
      },
      count: 2,
    });

    assert.equal(generated.length, 2);
    assert.equal(generated[0].approved, true);
    assert.equal(generated[0].validationWarnings.length, 0);
    assert.equal(generated[1].approved, false);
    assert.ok(
      generated[1].validationWarnings.some((w) => w.includes('SAVE20'))
    );

    // Send preparation picks ONLY from approved variants even if unapproved items exist in pool
    const prepared = await prepareEmailContent({
      subjectTemplate: 'Fallback Subject',
      bodyHtmlTemplate: '',
      bodyTextTemplate: 'Fallback Body',
      variables: { name: 'Mia' },
      recipientEmail: 'mia@example.com',
      protectedTokens: ['SAVE20'],
      variants: generated,
      aiMode: 'variant_pool',
      aiConfig: baseConfig,
      includeUnsubscribe: false,
      rng: () => 0.99,
    });

    assert.equal(prepared.subject, 'Spring deal for Mia');
    assert.equal(prepared.bodyText, 'Hi Mia, apply SAVE20 at https://shop.test now!');
    assert.ok(prepared.providerLabel.startsWith('variant-pool:#1/1'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('LocalLlamaManager scans GGUF models safely and ignores temporary weight files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bulkmail-llama-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'Qwen3-4B.gguf'), 'weights');
    fs.writeFileSync(path.join(tmpDir, 'download.tmp.gguf'), 'partial');
    fs.writeFileSync(path.join(tmpDir, 'readme.txt'), 'ignore me');

    const mgr = new LocalLlamaManager(tmpDir, 8089);
    const status = mgr.getStatus();
    assert.equal(status.models.length, 1);
    assert.equal(status.models[0].filename, 'Qwen3-4B.gguf');
    assert.equal(status.endpointUrl, 'http://127.0.0.1:8089/v1');
    assert.equal(status.running, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('OpenAICompatibleRewriteProvider normalizes pasted /chat/completions URLs and strips <think> tags', async () => {
  let seenPath = '';
  const server = http.createServer((req, res) => {
    seenPath = req.url ?? '';
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content:
                '<think>Consider {draft: "bad"}</think>\n```json\n{"subject":"Clean Subject","body":"Hi Sam, SAVE15 works cleanly."}\n```',
            },
          },
        ],
      })
    );
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  try {
    const out = await prepareEmailContent({
      subjectTemplate: 'Offer',
      bodyHtmlTemplate: '',
      bodyTextTemplate: 'Hi {{name}}, SAVE15 is live.',
      variables: { name: 'Sam' },
      recipientEmail: 'sam@example.com',
      protectedTokens: ['SAVE15'],
      aiMode: 'openai_compatible',
      aiConfig: {
        ...baseConfig,
        mode: 'openai_compatible',
        providerName: 'NVIDIA NIM',
        endpointUrl: `http://127.0.0.1:${addr.port}/v1/chat/completions`,
        model: 'mistralai/mistral-large-4-1t-a52b',
        fallbackToTemplate: false,
      },
      includeUnsubscribe: false,
    });

    assert.equal(seenPath, '/v1/chat/completions');
    assert.equal(out.subject, 'Clean Subject');
    assert.equal(out.bodyText, 'Hi Sam, SAVE15 works cleanly.');
    assert.equal(out.fallbackUsed, false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('OpenAICompatibleRewriteProvider sets reasoning_effort low on NVIDIA Mistral Large 4 and retries cleanly on 400', async () => {
  const originalFetch = globalThis.fetch;
  const capturedPayloads: Array<Record<string, unknown>> = [];

  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    capturedPayloads.push(body);
    if (capturedPayloads.length === 1) {
      return new Response(JSON.stringify({ message: 'unsupported param' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                subject: 'Fast NIM Subject',
                body: 'Hi Sam, use SAVE15.',
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const out = await prepareEmailContent({
      subjectTemplate: 'Offer',
      bodyHtmlTemplate: '',
      bodyTextTemplate: 'Hi {{name}}, use SAVE15.',
      variables: { name: 'Sam' },
      recipientEmail: 'sam@example.com',
      protectedTokens: ['SAVE15'],
      aiMode: 'openai_compatible',
      aiConfig: {
        ...baseConfig,
        mode: 'openai_compatible',
        providerName: 'NVIDIA NIM',
        endpointUrl: 'https://integrate.api.nvidia.com/v1',
        model: 'mistralai/mistral-large-4-1t-a52b',
        apiKey: 'nvapi-test-only',
        fallbackToTemplate: false,
      },
      includeUnsubscribe: false,
    });

    assert.equal(capturedPayloads.length, 2);
    assert.equal(capturedPayloads[0].reasoning_effort, 'low');
    assert.equal(capturedPayloads[0].max_tokens, 2048);
    assert.equal(capturedPayloads[1].reasoning_effort, undefined);
    assert.equal(out.subject, 'Fast NIM Subject');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
