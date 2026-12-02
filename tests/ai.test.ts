import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { prepareEmailContent } from '../server/ai/providers';
import {
  interpolateVariables,
  resolveSpintax,
  verifyProtectedTokensIntact,
} from '../server/ai/templateEngine';
import type { InternalAIConfig } from '../server/db';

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
