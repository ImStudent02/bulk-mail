import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { parseEmailBodyFile } from '../server/parsers/bodyParser';
import { parseRecipientListInput } from '../server/parsers/listParser';

test('parses Excel .xlsx buffer with auto-detected columns and deduplication', () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Customer Name', 'Email Address', 'Company', 'Promo'],
    ['Alice', 'alice@example.com', 'Acme', 'SAVE20'],
    ['Bob', 'BOB@example.com', 'Beta', 'SAVE20'],
    ['Alice Dup', 'alice@example.com', 'Acme', 'SAVE20'],
    ['Bad Row', 'not-an-email', 'Gamma', 'NONE'],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Leads');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

  const res = parseRecipientListInput({
    buffer: buf,
    filename: 'leads.xlsx',
    suppressedEmails: new Set(['bob@example.com']),
  });

  assert.equal(res.preview.detectedEmailColumn, 'Email Address');
  assert.equal(res.preview.detectedNameColumn, 'Customer Name');
  assert.equal(res.preview.duplicateCount, 1);
  assert.equal(res.preview.suppressedCount, 1);
  assert.equal(res.preview.totalRows, 3);
  assert.equal(res.preview.validCount, 2);
  assert.equal(res.rows[0].variables.company, 'Acme');
  assert.equal(res.rows[0].variables.promo, 'SAVE20');
});

test('parses headerless txt list and Name <email> lines', () => {
  const res = parseRecipientListInput({
    rawText: 'first@example.com\nJane Doe <jane@example.org>',
    filename: 'contacts.txt',
  });
  assert.equal(res.rows.length, 2);
  assert.equal(res.rows[0].email, 'first@example.com');
  assert.equal(res.rows[1].email, 'jane@example.org');
  assert.equal(res.rows[1].name, 'Jane Doe');
});

test('parses .txt, .md, and .html email body files and strips dangerous scripts', async () => {
  const txtParsed = await parseEmailBodyFile(
    Buffer.from('Subject: Flash Sale {{name}}\n\nHello {{name}},\nSave 20% today!'),
    'promo.txt'
  );
  assert.equal(txtParsed.suggestedSubject, 'Flash Sale {{name}}');
  assert.equal(txtParsed.sourceType, 'txt');
  assert.ok(txtParsed.bodyHtml.includes('Save 20% today!'));
  assert.deepEqual(txtParsed.detectedVariables, ['name']);

  const mdParsed = await parseEmailBodyFile(
    Buffer.from('# Spring Announcement\n\nHi **{{name}}**, visit [our shop](https://example.com).'),
    'announcement.md'
  );
  assert.equal(mdParsed.suggestedSubject, 'Spring Announcement');
  assert.equal(mdParsed.sourceType, 'md');
  assert.ok(mdParsed.bodyHtml.includes('<strong>{{name}}</strong>'));
  assert.ok(mdParsed.bodyHtml.includes('https://example.com'));

  const htmlParsed = await parseEmailBodyFile(
    Buffer.from(
      '<html><head><title>VIP Offer</title></head><body><p>Hello</p><script>alert(1)</script></body></html>'
    ),
    'offer.html'
  );
  assert.equal(htmlParsed.suggestedSubject, 'VIP Offer');
  assert.ok(!htmlParsed.bodyHtml.includes('<script>'));
  assert.ok(htmlParsed.bodyHtml.includes('<p>Hello</p>'));
});
