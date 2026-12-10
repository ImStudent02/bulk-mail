import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatCampaignLogsCsv,
  formatCampaignLogsText,
} from '../client/src/utils/clipboard';
import { createApp } from '../server/app';
import { AppDatabase, InternalSenderRecord } from '../server/db';
import { MailTransport, OutgoingEmailMessage } from '../server/mailer/smtpMailer';
import { CampaignWorker } from '../server/worker/campaignWorker';
import { buildRecipientsCsv } from '../shared/csv';
import type { CampaignDTO, CampaignJobDTO } from '../shared/types';

const sampleCampaign: CampaignDTO = {
  id: 7,
  name: 'Spring Launch',
  listId: 1,
  listName: 'VIP Leads',
  subjectTemplate: 'Hello',
  bodyHtmlTemplate: '<p>Hi</p>',
  bodyTextTemplate: 'Hi',
  bodySourceType: 'editor',
  aiMode: 'none',
  protectedTokens: [],
  variants: [],
  senderIds: [],
  attachments: [],
  includeUnsubscribe: true,
  dedupeDays: 0,
  scheduledAt: null,
  sendWindowStart: null,
  sendWindowEnd: null,
  status: 'completed',
  totalJobs: 2,
  sentCount: 1,
  failedCount: 1,
  skippedCount: 0,
  pendingCount: 0,
  createdAt: '2026-12-02T10:00:00.000Z',
  startedAt: '2026-12-02T10:00:01.000Z',
  completedAt: '2026-12-02T10:01:00.000Z',
};

const sampleJobs: CampaignJobDTO[] = [
  {
    id: 1,
    campaignId: 7,
    recipientEmail: 'ok@example.com',
    senderId: 1,
    senderEmail: 'from@example.com',
    status: 'sent',
    finalSubject: 'Hi, "Alex"',
    finalBodyPreview: 'Hi Alex',
    aiUsed: 'none',
    errorMessage: null,
    attempts: 1,
    sentAt: '2026-12-02T10:00:05.000Z',
    createdAt: '2026-12-02T10:00:00.000Z',
  },
  {
    id: 2,
    campaignId: 7,
    recipientEmail: 'bad@example.com',
    senderId: 1,
    senderEmail: 'from@example.com',
    status: 'failed',
    finalSubject: 'Hi',
    finalBodyPreview: null,
    aiUsed: null,
    errorMessage: '550 5.1.1 User unknown, rejected',
    attempts: 1,
    sentAt: null,
    createdAt: '2026-12-02T10:00:00.000Z',
  },
];

test('formats campaign logs cleanly as readable text and RFC-4180 CSV', () => {
  const txt = formatCampaignLogsText(sampleCampaign, sampleJobs);
  assert.ok(txt.includes('Campaign: Spring Launch'));
  assert.ok(txt.includes('[SENT] ok@example.com via from@example.com'));
  assert.ok(txt.includes('[FAILED] bad@example.com via from@example.com'));
  assert.ok(txt.includes('Error: 550 5.1.1 User unknown, rejected'));

  const csv = formatCampaignLogsCsv(sampleJobs);
  assert.ok(csv.startsWith('\uFEFFRecipient Email,'));
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 3);
  assert.ok(lines[1].includes('"Hi, ""Alex"""'));
  assert.ok(lines[2].includes('"550 5.1.1 User unknown, rejected"'));
});

test('exports cleaned CSV from saved lists and executed campaigns excluding failed/bounced/dead emails', async () => {
  const csvSample = buildRecipientsCsv(
    ['Email', 'Name', 'Institution', 'District'],
    [
      {
        email: 'clean@college.edu',
        name: 'Principal, Patel',
        variables: { Institution: 'Sci College', District: 'Rajkot', Email: 'clean@college.edu' },
      },
    ]
  );
  assert.ok(csvSample.startsWith('\uFEFFemail,name,Institution,District\r\n'));
  assert.ok(csvSample.includes('clean@college.edu,"Principal, Patel",Sci College,Rajkot'));

  const db = new AppDatabase(':memory:');
  const transport: MailTransport = {
    async verify(sender: InternalSenderRecord) {
      return { ok: true, message: sender.email };
    },
    async send(_sender: InternalSenderRecord, message: OutgoingEmailMessage) {
      if (message.to === 'fail@example.com') {
        throw new Error('550 5.1.1 User unknown, rejected');
      }
      return { messageId: 'ok-1' };
    },
  };
  const worker = new CampaignWorker(db, transport, undefined, 60000);
  const app = createApp({ db, transport, worker, port: 3000 });
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    db.createSender({
      name: 'Sender',
      email: 'from@example.com',
      providerPreset: 'custom',
      smtpHost: 'smtp.example.com',
      smtpPort: 587,
      smtpSecure: false,
      smtpUser: 'from@example.com',
      smtpPass: 'secret',
      dailyLimit: 500,
      minDelaySec: 0,
      maxDelaySec: 0,
    });

    const list = db.createRecipientList(
      'College Master List',
      'colleges.xlsx',
      ['Institution', 'District'],
      [
        {
          email: 'good@college.edu',
          name: 'Dr. Shah',
          variables: { Institution: 'City College', District: 'Junagadh' },
          isValid: true,
        },
        {
          email: 'bouncedlater@college.edu',
          name: 'Later Bounce',
          variables: { Institution: 'Old College', District: 'Rajkot' },
          isValid: true,
        },
        {
          email: 'deadnx@missing.invalid',
          name: 'Dead MX',
          variables: { Institution: 'Dead Inst', District: 'Surat' },
          isValid: true,
        },
        {
          email: 'fail@example.com',
          name: 'SMTP Fail',
          variables: { Institution: 'Fail Inst', District: 'Kutch' },
          isValid: true,
        },
        {
          email: 'badsyntax',
          name: 'Bad',
          variables: { Institution: 'Bad Inst', District: 'Anand' },
          isValid: false,
        },
      ]
    );

    const camp = db.createCampaign({
      name: 'Executed Promo',
      listId: list.id,
      subjectTemplate: 'Hello',
      bodyHtmlTemplate: '',
      bodyTextTemplate: 'Hi',
      bodySourceType: 'editor',
      aiMode: 'none',
      protectedTokens: [],
      senderIds: [],
      includeUnsubscribe: false,
      startImmediately: true,
    });

    for (let i = 0; i < 5; i++) {
      db.db.prepare('UPDATE senders SET cooldown_until = NULL').run();
      await worker.tick();
      await worker.waitForIdle();
    }

    // After execution, user syncs a bounce into suppression AND marks a dead domain via MX
    db.addSuppression('bouncedlater@college.edu', 'bounced');
    db.markDeadDomainsInvalid(list.id, new Map([['missing.invalid', 'Domain not found (NXDOMAIN)']]));

    const listRes = await fetch(`${baseUrl}/api/lists/${list.id}/export?mode=clean`);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.headers.get('x-export-count'), '2');
    assert.equal(listRes.headers.get('x-excluded-count'), '3');
    const listCsv = await listRes.text();
    assert.ok(listCsv.includes('good@college.edu,Dr. Shah,City College,Junagadh'));
    assert.ok(listCsv.includes('fail@example.com')); // syntax/MX valid in list
    assert.ok(!listCsv.includes('bouncedlater@college.edu'));
    assert.ok(!listCsv.includes('deadnx@missing.invalid'));
    assert.ok(!listCsv.includes('badsyntax'));

    const campRes = await fetch(`${baseUrl}/api/campaigns/${camp.id}/export-clean`);
    assert.equal(campRes.status, 200);
    assert.equal(campRes.headers.get('x-export-count'), '1');
    assert.equal(campRes.headers.get('x-excluded-count'), '4');
    const campCsv = await campRes.text();
    assert.ok(campCsv.includes('good@college.edu,Dr. Shah,City College,Junagadh'));
    // Campaign clean export drops failed SMTP, skipped invalid, dead MX, and post-campaign bounces
    assert.ok(!campCsv.includes('fail@example.com'));
    assert.ok(!campCsv.includes('bouncedlater@college.edu'));
    assert.ok(!campCsv.includes('deadnx@missing.invalid'));
    assert.ok(!campCsv.includes('badsyntax'));
  } finally {
    worker.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
