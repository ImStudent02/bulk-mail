import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../server/app';
import { AppDatabase, InternalSenderRecord } from '../server/db';
import { MailTransport, OutgoingEmailMessage } from '../server/mailer/smtpMailer';
import { CampaignWorker } from '../server/worker/campaignWorker';

class MockTransport implements MailTransport {
  public sentMessages: Array<{ from: string; to: string; subject: string; text: string }> = [];

  async verify(sender: InternalSenderRecord) {
    return { ok: true, message: `Verified ${sender.email}` };
  }

  async send(sender: InternalSenderRecord, message: OutgoingEmailMessage) {
    this.sentMessages.push({
      from: sender.email,
      to: message.to,
      subject: message.subject,
      text: message.text,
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
