import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { LocalLlamaManager } from '../server/ai/llamaManager';
import { createApp } from '../server/app';
import { AppDatabase, InternalSenderRecord } from '../server/db';
import { MailTransport, OutgoingAttachment, OutgoingEmailMessage } from '../server/mailer/smtpMailer';
import { CampaignWorker } from '../server/worker/campaignWorker';

class MockTransport implements MailTransport {
  public sentMessages: Array<{
    from: string;
    to: string;
    subject: string;
    text: string;
    attachments?: OutgoingAttachment[];
  }> = [];

  async verify(sender: InternalSenderRecord) {
    return { ok: true, message: `Verified ${sender.email}` };
  }

  async send(sender: InternalSenderRecord, message: OutgoingEmailMessage) {
    this.sentMessages.push({
      from: sender.email,
      to: message.to,
      subject: message.subject,
      text: message.text,
      attachments: message.attachments,
    });
    return { messageId: `mock-${this.sentMessages.length}` };
  }
}

test('API masks secrets, rotates multiple senders, and respects suppression list', async () => {
  const db = new AppDatabase(':memory:');
  const transport = new MockTransport();
  const worker = new CampaignWorker(db, transport, () => 'http://127.0.0.1:3000', 60000);
  const app = createApp({ db, transport, worker, port: 3000 });

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Add two senders with 1s delay so we can rotate cleanly in test
    const s1 = await fetch(`${baseUrl}/api/senders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sender One',
        email: 's1@example.com',
        providerPreset: 'custom',
        smtpHost: 'smtp.example.com',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: 's1@example.com',
        smtpPass: 'super-secret-1',
        dailyLimit: 50,
        minDelaySec: 60,
        maxDelaySec: 60,
      }),
    }).then((r) => r.json());
    assert.equal(s1.hasPassword, true);
    assert.equal(s1.smtpPass, undefined);

    const s2 = await fetch(`${baseUrl}/api/senders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sender Two',
        email: 's2@example.com',
        providerPreset: 'custom',
        smtpHost: 'smtp.example.com',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: 's2@example.com',
        smtpPass: 'super-secret-2',
        dailyLimit: 50,
        minDelaySec: 60,
        maxDelaySec: 60,
      }),
    }).then((r) => r.json());
    assert.equal(s2.hasPassword, true);

    // 2. Add suppression and import a 4-row list (2 valid, 1 suppressed, 1 invalid)
    await fetch(`${baseUrl}/api/suppressions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'blocked@example.com', reason: 'unsubscribed' }),
    });

    const fd = new FormData();
    fd.append('listName', 'Test Campaign List');
    fd.append(
      'rawText',
      'email,name\nuser1@example.com,Alice\nuser2@example.com,Bob\nblocked@example.com,Blocked\nbad-email,Invalid'
    );
    fd.append('filename', 'test.csv');
    const imported = await fetch(`${baseUrl}/api/lists/import`, {
      method: 'POST',
      body: fd,
    }).then((r) => r.json());
    assert.equal(imported.list.totalCount, 4);

    // 3. Create campaign (draft so we drive worker ticks deterministically)
    const camp = await fetch(`${baseUrl}/api/campaigns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Promo Launch',
        listId: imported.list.id,
        subjectTemplate: '{Hi|Hello} {{name}}',
        bodyTextTemplate: 'Special announcement for {{name}}.',
        bodyHtmlTemplate: '',
        bodySourceType: 'editor',
        aiMode: 'spintax',
        protectedTokens: [],
        senderIds: [],
        includeUnsubscribe: true,
        startImmediately: false,
      }),
    }).then((r) => r.json());
    assert.equal(camp.skippedCount, 2);
    assert.equal(camp.pendingCount, 2);

    // Start campaign, wait for initial async tick, then drive remaining ticks until complete
    await fetch(`${baseUrl}/api/campaigns/${camp.id}/start`, { method: 'POST' });
    await worker.waitForIdle();

    for (let i = 0; i < 4; i++) {
      await worker.tick();
      await worker.waitForIdle();
    }

    const finalCamp = await fetch(`${baseUrl}/api/campaigns/${camp.id}`).then((r) => r.json());
    assert.equal(finalCamp.sentCount, 2);
    assert.equal(finalCamp.skippedCount, 2);
    assert.equal(finalCamp.status, 'completed');

    assert.equal(transport.sentMessages.length, 2);
    assert.notEqual(transport.sentMessages[0].from, transport.sentMessages[1].from);

    // 4. Test body file upload endpoint (.md), system status, and unsubscribe endpoint
    const bodyFd = new FormData();
    bodyFd.append(
      'file',
      new Blob(['Subject: Hello {{name}}\n\nWelcome **{{name}}**!'], { type: 'text/plain' }),
      'announcement.txt'
    );
    const parsedBody = await fetch(`${baseUrl}/api/body/parse`, {
      method: 'POST',
      body: bodyFd,
    }).then((r) => r.json());
    assert.equal(parsedBody.suggestedSubject, 'Hello {{name}}');
    assert.equal(parsedBody.sourceType, 'txt');

    const unsubRes = await fetch(`${baseUrl}/api/unsubscribe?email=optout@example.com`);
    assert.equal(unsubRes.status, 200);
    const suppressions = await fetch(`${baseUrl}/api/suppressions`).then((r) => r.json());
    assert.ok(suppressions.some((s: { email: string }) => s.email === 'optout@example.com'));
  } finally {
    worker.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});

test('supports multiple optional email attachments, delivery, cleanup, and DB migration', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bulkmail-att-'));
  const uploadsDir = path.join(tmpDir, 'uploads');
  const dbPath = path.join(tmpDir, 'legacy.db');

  // Seed legacy database without attachments_json column to verify migration
  const legacyDb = new DatabaseSync(dbPath);
  legacyDb.exec(`
    CREATE TABLE campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      list_id INTEGER NOT NULL,
      subject_template TEXT NOT NULL,
      body_html_template TEXT NOT NULL,
      body_text_template TEXT NOT NULL,
      body_source_type TEXT NOT NULL DEFAULT 'editor',
      ai_mode TEXT NOT NULL DEFAULT 'none',
      protected_tokens_json TEXT NOT NULL DEFAULT '[]',
      sender_ids_json TEXT NOT NULL DEFAULT '[]',
      include_unsubscribe INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'draft',
      total_jobs INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      skipped_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT
    );
  `);
  legacyDb.close();

  const db = new AppDatabase(dbPath);
  const transport = new MockTransport();
  const worker = new CampaignWorker(db, transport, undefined, 60000, uploadsDir);
  const app = createApp({ db, transport, worker, port: 3000, uploadsDir });

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    await fetch(`${baseUrl}/api/senders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Promo Sender',
        email: 'promo@example.com',
        providerPreset: 'custom',
        smtpHost: 'smtp.example.com',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: 'promo@example.com',
        smtpPass: 'secret',
        dailyLimit: 50,
        minDelaySec: 1,
        maxDelaySec: 1,
      }),
    });

    const listFd = new FormData();
    listFd.append('listName', 'Att List');
    listFd.append('rawText', 'alice@example.com');
    listFd.append('filename', 'att.txt');
    const listRes = await fetch(`${baseUrl}/api/lists/import`, {
      method: 'POST',
      body: listFd,
    }).then((r) => r.json());

    // Upload 2 attachments at once
    const attFd = new FormData();
    attFd.append('files', new Blob(['PDF content'], { type: 'application/pdf' }), 'brochure.pdf');
    attFd.append('files', new Blob(['PNG bytes'], { type: 'image/png' }), 'banner.png');
    const uploaded = await fetch(`${baseUrl}/api/attachments`, {
      method: 'POST',
      body: attFd,
    }).then((r) => r.json());
    assert.equal(uploaded.attachments.length, 2);

    // Send test email with both attachments
    const sendersList = await fetch(`${baseUrl}/api/senders`).then((r) => r.json());
    const testSendRes = await fetch(`${baseUrl}/api/campaigns/send-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        senderId: sendersList[0].id,
        testEmail: 'me@example.com',
        subjectTemplate: 'Test With Files',
        bodyTextTemplate: 'See attached files.',
        bodyHtmlTemplate: '',
        aiMode: 'none',
        protectedTokens: [],
        includeUnsubscribe: false,
        attachments: uploaded.attachments,
      }),
    }).then((r) => r.json());
    assert.equal(testSendRes.ok, true);
    assert.equal(transport.sentMessages[0].attachments?.length, 2);

    // Create & run campaign with both attachments
    const camp = await fetch(`${baseUrl}/api/campaigns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'With Attachments',
        listId: listRes.list.id,
        subjectTemplate: 'Attached Docs',
        bodyTextTemplate: 'Hello!',
        bodyHtmlTemplate: '',
        bodySourceType: 'editor',
        aiMode: 'none',
        protectedTokens: [],
        senderIds: [],
        attachments: uploaded.attachments,
        includeUnsubscribe: false,
        startImmediately: true,
      }),
    }).then((r) => r.json());
    assert.equal(camp.attachments.length, 2);

    await worker.waitForIdle();
    await worker.tick();
    await worker.waitForIdle();

    assert.equal(transport.sentMessages.length, 2);
    assert.equal(transport.sentMessages[1].attachments?.[0].filename, 'brochure.pdf');
    assert.equal(transport.sentMessages[1].attachments?.[1].filename, 'banner.png');
    assert.equal(fs.existsSync(transport.sentMessages[1].attachments![0].path), true);

    // Delete campaign and verify orphaned disk attachments are removed
    await fetch(`${baseUrl}/api/campaigns/${camp.id}`, { method: 'DELETE' });
    assert.equal(
      fs.existsSync(path.join(uploadsDir, uploaded.attachments[0].storedName)),
      false
    );
  } finally {
    worker.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('edits draft and paused campaigns safely while blocking edits on running/completed campaigns', async () => {
  const db = new AppDatabase(':memory:');
  const transport = new MockTransport();
  const worker = new CampaignWorker(db, transport, undefined, 60000);
  const app = createApp({ db, transport, worker, port: 3000 });

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const sender = await fetch(`${baseUrl}/api/senders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'S1',
        email: 's1@example.com',
        providerPreset: 'custom',
        smtpHost: 'smtp.example.com',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: 's1@example.com',
        smtpPass: 'secret',
        dailyLimit: 50,
        minDelaySec: 1,
        maxDelaySec: 1,
      }),
    }).then((r) => r.json());

    const fd1 = new FormData();
    fd1.append('listName', 'One');
    fd1.append('rawText', 'a@example.com');
    fd1.append('filename', 'one.txt');
    const l1 = await fetch(`${baseUrl}/api/lists/import`, { method: 'POST', body: fd1 }).then((r) =>
      r.json()
    );

    const fd2 = new FormData();
    fd2.append('listName', 'Two');
    fd2.append('rawText', 'b@example.com\nc@example.com');
    fd2.append('filename', 'two.txt');
    const l2 = await fetch(`${baseUrl}/api/lists/import`, { method: 'POST', body: fd2 }).then((r) =>
      r.json()
    );

    // 1. Create draft campaign with list 1, then edit draft to use list 2 and new subject
    const draft = await fetch(`${baseUrl}/api/campaigns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Draft Camp',
        listId: l1.list.id,
        subjectTemplate: 'Old Subject',
        bodyTextTemplate: 'Old Body',
        bodyHtmlTemplate: '',
        bodySourceType: 'editor',
        aiMode: 'none',
        protectedTokens: [],
        senderIds: [],
        includeUnsubscribe: false,
        startImmediately: false,
      }),
    }).then((r) => r.json());
    assert.equal(draft.totalJobs, 1);

    const updatedDraft = await fetch(`${baseUrl}/api/campaigns/${draft.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Edited Draft',
        listId: l2.list.id,
        subjectTemplate: 'Updated Subject',
        bodyTextTemplate: 'Updated Body',
        senderIds: [sender.id],
      }),
    }).then((r) => r.json());
    assert.equal(updatedDraft.name, 'Edited Draft');
    assert.equal(updatedDraft.totalJobs, 2);
    assert.equal(updatedDraft.pendingCount, 2);
    assert.deepEqual(updatedDraft.senderIds, [sender.id]);

    // 2. Start campaign (sends 1 email), pause it, verify running edit is blocked, paused edit updates remaining
    await fetch(`${baseUrl}/api/campaigns/${draft.id}/start`, { method: 'POST' });
    await worker.waitForIdle();
    await fetch(`${baseUrl}/api/campaigns/${draft.id}/pause`, { method: 'POST' });

    const badListChange = await fetch(`${baseUrl}/api/campaigns/${draft.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ listId: l1.list.id }),
    });
    assert.equal(badListChange.status, 400);

    const resumedAfterEdit = await fetch(`${baseUrl}/api/campaigns/${draft.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subjectTemplate: 'Fixed Typo Subject',
        bodyTextTemplate: 'Fixed Body',
        startImmediately: true,
      }),
    }).then((r) => r.json());
    assert.equal(resumedAfterEdit.status, 'running');

    // Wait past 1s sender cooldown and send the 2nd pending email
    await new Promise((r) => setTimeout(r, 1150));
    await worker.tick();
    await worker.waitForIdle();

    assert.equal(transport.sentMessages.length, 2);
    assert.equal(transport.sentMessages[0].subject, 'Updated Subject');
    assert.equal(transport.sentMessages[1].subject, 'Fixed Typo Subject');

    const completedEdit = await fetch(`${baseUrl}/api/campaigns/${draft.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subjectTemplate: 'Too Late' }),
    });
    assert.equal(completedEdit.status, 400);
  } finally {
    worker.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});

test('generates variant pool via API, enforces approved variants on launch, and delivers random approved bodies', async () => {
  const db = new AppDatabase(':memory:');
  const transport = new MockTransport();
  const worker = new CampaignWorker(db, transport, undefined, 60000);
  const tmpModels = fs.mkdtempSync(path.join(os.tmpdir(), 'bulkmail-models-'));
  fs.writeFileSync(path.join(tmpModels, 'Demo-4B.gguf'), 'gguf');
  const llamaManager = new LocalLlamaManager(tmpModels, 18082);
  const app = createApp({ db, transport, worker, port: 3000, llamaManager });

  // Mock OpenAI-compatible AI server producing 2 distinct variations
  let aiCalls = 0;
  const aiServer = http.createServer((_req, res) => {
    aiCalls++;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                subject: `Variant ${aiCalls} for {{name}}`,
                body: `Fresh angle #${aiCalls} for {{name}} at {{company}}. Code SAVE10.`,
              }),
            },
          },
        ],
      })
    );
  });

  await new Promise<void>((resolve) => aiServer.listen(0, '127.0.0.1', resolve));
  const aiAddr = aiServer.address();
  assert.ok(aiAddr && typeof aiAddr === 'object');

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // Verify llama status endpoint scans local models
    const llamaStatus = await fetch(`${baseUrl}/api/ai/llama/status`).then((r) => r.json());
    assert.equal(llamaStatus.models.length, 1);
    assert.equal(llamaStatus.models[0].filename, 'Demo-4B.gguf');

    // Configure AI pointing at mock server
    await fetch(`${baseUrl}/api/ai/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'openai_compatible',
        providerName: 'Mock Local AI',
        endpointUrl: `http://127.0.0.1:${aiAddr.port}/v1`,
        model: 'Demo-4B.gguf',
      }),
    });

    await fetch(`${baseUrl}/api/senders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sender',
        email: 'pool@example.com',
        providerPreset: 'custom',
        smtpHost: 'smtp.example.com',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: 'pool@example.com',
        smtpPass: 'secret',
        dailyLimit: 50,
        minDelaySec: 1,
        maxDelaySec: 1,
      }),
    });

    const listFd = new FormData();
    listFd.append('listName', 'Pool Recipients');
    listFd.append(
      'rawText',
      'email,name,company\nr1@example.com,Ava,Alpha\nr2@example.com,Ben,Beta'
    );
    listFd.append('filename', 'pool.csv');
    const listRes = await fetch(`${baseUrl}/api/lists/import`, {
      method: 'POST',
      body: listFd,
    }).then((r) => r.json());

    // Generate 2 variants upfront before campaign launch
    const genRes = await fetch(`${baseUrl}/api/ai/generate-variants`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subjectTemplate: 'Hello {{name}}',
        bodyTextTemplate: 'Hi {{name}} at {{company}}, use SAVE10.',
        bodyHtmlTemplate: '',
        protectedTokens: ['SAVE10'],
        listId: listRes.list.id,
        count: 2,
      }),
    }).then((r) => r.json());
    assert.equal(genRes.variants.length, 2);
    assert.equal(genRes.variants[0].approved, true);
    assert.equal(genRes.variants[1].approved, true);

    // Also verify streaming NDJSON mode yields individual variants progressively
    const streamRes = await fetch(`${baseUrl}/api/ai/generate-variants`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subjectTemplate: 'Hello {{name}}',
        bodyTextTemplate: 'Hi {{name}} at {{company}}, use SAVE10.',
        bodyHtmlTemplate: '',
        protectedTokens: ['SAVE10'],
        listId: listRes.list.id,
        count: 2,
        stream: true,
      }),
    });
    assert.ok(streamRes.headers.get('content-type')?.includes('application/x-ndjson'));
    const ndjsonLines = (await streamRes.text())
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { type: string; current?: number; count?: number });
    assert.equal(ndjsonLines.filter((m) => m.type === 'variant').length, 2);
    assert.equal(ndjsonLines[ndjsonLines.length - 1]?.type, 'done');
    assert.equal(ndjsonLines[ndjsonLines.length - 1]?.count, 2);

    // Starting a variant_pool campaign with 0 approved variants must return 400
    const unapprovedStart = await fetch(`${baseUrl}/api/campaigns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Empty Pool Launch',
        listId: listRes.list.id,
        subjectTemplate: 'Hello {{name}}',
        bodyTextTemplate: 'Hi {{name}} at {{company}}, use SAVE10.',
        bodyHtmlTemplate: '',
        bodySourceType: 'editor',
        aiMode: 'variant_pool',
        protectedTokens: ['SAVE10'],
        variants: [{ ...genRes.variants[0], approved: false }],
        senderIds: [],
        includeUnsubscribe: false,
        startImmediately: true,
      }),
    });
    assert.equal(unapprovedStart.status, 400);

    // Reset AI call counter to verify ZERO AI calls happen while worker sends
    const callsAfterPreGen = aiCalls;

    const launched = await fetch(`${baseUrl}/api/campaigns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Validated Pool Campaign',
        listId: listRes.list.id,
        subjectTemplate: 'Hello {{name}}',
        bodyTextTemplate: 'Hi {{name}} at {{company}}, use SAVE10.',
        bodyHtmlTemplate: '',
        bodySourceType: 'editor',
        aiMode: 'variant_pool',
        protectedTokens: ['SAVE10'],
        variants: genRes.variants,
        senderIds: [],
        includeUnsubscribe: false,
        startImmediately: true,
      }),
    }).then((r) => r.json());
    assert.equal(launched.variants.length, 2);

    await worker.waitForIdle();
    await new Promise((r) => setTimeout(r, 1150));
    await worker.tick();
    await worker.waitForIdle();

    // Zero additional AI requests occurred during sending!
    assert.equal(aiCalls, callsAfterPreGen);
    assert.equal(transport.sentMessages.length, 2);
    assert.ok(transport.sentMessages[0].text.includes('Alpha'));
    assert.ok(transport.sentMessages[0].text.includes('SAVE10'));
    assert.ok(transport.sentMessages[1].text.includes('Beta'));
    assert.ok(transport.sentMessages[1].text.includes('SAVE10'));

    const jobs = await fetch(`${baseUrl}/api/campaigns/${launched.id}/jobs`).then((r) =>
      r.json()
    );
    assert.ok(
      jobs.every(
        (j: { status: string; aiUsed: string | null }) =>
          j.status === 'sent' && Boolean(j.aiUsed?.startsWith('variant-pool:#'))
      )
    );
  } finally {
    worker.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => aiServer.close(() => resolve()));
    db.close();
    fs.rmSync(tmpModels, { recursive: true, force: true });
  }
});

test('edits and deletes individual recipient rows inside saved lists and updates draft campaigns', async () => {
  const db = new AppDatabase(':memory:');
  const transport = new MockTransport();
  const worker = new CampaignWorker(db, transport, undefined, 60000);
  const app = createApp({ db, transport, worker, port: 3000 });

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const fd = new FormData();
    fd.append('listName', 'OCR Schools');
    fd.append(
      'rawText',
      'School,Email\nGood School,good@school.com\nSpace School,bad name@school.com\nJunk Row,not-available'
    );
    fd.append('filename', 'schools.csv');
    const imp = await fetch(`${baseUrl}/api/lists/import`, {
      method: 'POST',
      body: fd,
    }).then((r) => r.json());
    assert.equal(imp.list.totalCount, 3);
    assert.equal(imp.list.validCount, 1);

    // Create draft campaign linked to this list
    const camp = await fetch(`${baseUrl}/api/campaigns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'School Draft',
        listId: imp.list.id,
        subjectTemplate: 'Hello',
        bodyTextTemplate: 'Hi!',
        bodyHtmlTemplate: '',
        bodySourceType: 'editor',
        aiMode: 'none',
        protectedTokens: [],
        senderIds: [],
        includeUnsubscribe: false,
        startImmediately: false,
      }),
    }).then((r) => r.json());
    assert.equal(camp.pendingCount, 1);
    assert.equal(camp.skippedCount, 2);

    // Fetch recipients, fix the OCR typo row, and delete the non-email junk row
    const loaded = await fetch(`${baseUrl}/api/lists/${imp.list.id}/recipients`).then((r) =>
      r.json()
    );
    const badRow = loaded.recipients.find((r: { email: string }) => r.email.includes('bad name'));
    const junkRow = loaded.recipients.find((r: { email: string }) => r.email === 'not-available');

    const edited = await fetch(
      `${baseUrl}/api/lists/${imp.list.id}/recipients/${badRow.id}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'fixed.name@school.com',
          name: 'School\nOne &Amp Co&Nbsp',
        }),
      }
    ).then((r) => r.json());
    assert.equal(edited.recipient.isValid, true);
    assert.equal(edited.recipient.name, 'School One & Co');
    assert.equal(edited.list.validCount, 2);

    const removed = await fetch(
      `${baseUrl}/api/lists/${imp.list.id}/recipients/${junkRow.id}`,
      { method: 'DELETE' }
    ).then((r) => r.json());
    assert.equal(removed.list.totalCount, 2);
    assert.equal(removed.list.validCount, 2);

    // Draft campaign automatically synced to 2 pending, 0 skipped!
    const refreshedCamp = await fetch(`${baseUrl}/api/campaigns/${camp.id}`).then((r) =>
      r.json()
    );
    assert.equal(refreshedCamp.totalJobs, 2);
    assert.equal(refreshedCamp.pendingCount, 2);
    assert.equal(refreshedCamp.skippedCount, 0);
  } finally {
    worker.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});

test('supports bulk delete, bulk typo fixes, and bulk suppressions with draft campaign sync', async () => {
  const db = new AppDatabase(':memory:');
  const transport = new MockTransport();
  const worker = new CampaignWorker(db, transport, undefined, 60000);
  const app = createApp({ db, transport, worker, port: 3000 });

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const imp = await fetch(`${baseUrl}/api/lists/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        listName: 'Bulk Ops List',
        filename: 'bulk.csv',
        rawText: [
          'Name,Email',
          'Keep One,keep@gmail.com',
          'Typo Row,typo@gmil.com',
          'Dup Target Typo,keep@gmil.com',
          'Bad One,no-email-here',
          'Bad Two,www.@broken.org',
        ].join('\n'),
      }),
    }).then((r) => r.json());
    assert.equal(imp.list.totalCount, 5);
    assert.equal(imp.list.validCount, 3);

    const camp = await fetch(`${baseUrl}/api/campaigns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bulk Draft',
        listId: imp.list.id,
        subjectTemplate: 'Hi',
        bodyTextTemplate: 'Hello!',
        bodyHtmlTemplate: '',
        bodySourceType: 'editor',
        aiMode: 'none',
        protectedTokens: [],
        senderIds: [],
        includeUnsubscribe: false,
        startImmediately: false,
      }),
    }).then((r) => r.json());
    assert.equal(camp.totalJobs, 5);
    assert.equal(camp.pendingCount, 3);
    assert.equal(camp.skippedCount, 2);

    const loaded = await fetch(`${baseUrl}/api/lists/${imp.list.id}/recipients`).then((r) =>
      r.json()
    );
    const badIds = loaded.recipients
      .filter((r: { isValid: boolean }) => !r.isValid)
      .map((r: { id: number }) => r.id);
    assert.equal(badIds.length, 2);

    // Bulk delete invalid rows
    const bulkDelRes = await fetch(
      `${baseUrl}/api/lists/${imp.list.id}/recipients/bulk-delete`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipientIds: badIds }),
      }
    ).then((r) => r.json());
    assert.equal(bulkDelRes.deletedCount, 2);
    assert.equal(bulkDelRes.list.totalCount, 3);
    assert.equal(bulkDelRes.list.validCount, 3);

    // Bulk fix typos (one succeeds -> typo@gmail.com, one collides with keep@gmail.com -> skipped)
    const fixable = loaded.recipients.filter(
      (r: { suggestedEmail?: string }) => Boolean(r.suggestedEmail)
    );
    assert.equal(fixable.length, 2);
    const bulkFixRes = await fetch(
      `${baseUrl}/api/lists/${imp.list.id}/recipients/bulk-update`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updates: fixable.map((r: { id: number; suggestedEmail: string }) => ({
            id: r.id,
            email: r.suggestedEmail,
          })),
        }),
      }
    ).then((r) => r.json());
    assert.equal(bulkFixRes.updated.length, 1);
    assert.equal(bulkFixRes.updated[0].email, 'typo@gmail.com');
    assert.deepEqual(bulkFixRes.skippedDuplicates, ['keep@gmail.com']);

    const syncedCamp = await fetch(`${baseUrl}/api/campaigns/${camp.id}`).then((r) =>
      r.json()
    );
    assert.equal(syncedCamp.totalJobs, 3);
    assert.equal(syncedCamp.pendingCount, 3);
    assert.equal(syncedCamp.skippedCount, 0);

    // Bulk add & bulk delete suppressions
    const addSup = await fetch(`${baseUrl}/api/suppressions/bulk-add`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emails: ['a@example.com', 'b@example.com'], reason: 'manual' }),
    }).then((r) => r.json());
    assert.equal(addSup.addedCount, 2);

    const sups = await fetch(`${baseUrl}/api/suppressions`).then((r) => r.json());
    assert.equal(sups.length, 2);
    const delSup = await fetch(`${baseUrl}/api/suppressions/bulk-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: sups.map((s: { id: number }) => s.id) }),
    }).then((r) => r.json());
    assert.equal(delSup.deletedCount, 2);
  } finally {
    worker.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
