import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../server/app';
import { AppDatabase, computeEffectiveDailyLimit, InternalSenderRecord } from '../server/db';
import { classifyImapMessage } from '../server/deliverability/imapSync';
import { verifyEmailDomainsMx } from '../server/deliverability/dnsCheck';
import { MailTransport, OutgoingEmailMessage } from '../server/mailer/smtpMailer';
import { CampaignWorker, isWithinSendWindow } from '../server/worker/campaignWorker';
import { lintCampaignContent } from '../shared/contentLint';

class MockTransport implements MailTransport {
  public sentMessages: Array<{ from: string; to: string; subject: string }> = [];

  async verify(sender: InternalSenderRecord) {
    return { ok: true, message: `Verified ${sender.email}` };
  }

  async send(sender: InternalSenderRecord, message: OutgoingEmailMessage) {
    this.sentMessages.push({
      from: sender.email,
      to: message.to,
      subject: message.subject,
    });
    return { messageId: `mock-${this.sentMessages.length}` };
  }
}

test('content lint detects unknown variables, ALL CAPS, shorteners, and missing unsubscribe', () => {
  const warnings = lintCampaignContent({
    subject: 'ACT NOW 100% FREE!!!',
    bodyText: 'Hi {{nmae}}, click http://bit.ly/deal',
    bodyHtml: '',
    availableColumns: ['email', 'name', 'company'],
    includeUnsubscribe: false,
  });

  const codes = new Set(warnings.map((w) => w.code));
  assert.ok(codes.has('unknown_variables'));
  assert.ok(codes.has('all_caps_subject'));
  assert.ok(codes.has('spam_triggers'));
  assert.ok(codes.has('url_shortener'));
  assert.ok(codes.has('no_unsubscribe'));

  const clean = lintCampaignContent({
    subject: 'Quick product update for {{name}}',
    bodyText: 'Hi {{name}}, check out https://mydomain.com/news for details.',
    bodyHtml: '',
    availableColumns: ['email', 'name'],
    includeUnsubscribe: true,
  });
  assert.equal(clean.length, 0);
});

test('computes sender warmup daily caps and send time windows accurately', () => {
  assert.equal(
    computeEffectiveDailyLimit({
      dailyLimit: 50,
      warmupEnabled: true,
      warmupStartDate: '2026-12-02',
      warmupBaseLimit: 10,
      warmupDailyIncrement: 5,
      today: '2026-12-02',
    }),
    10
  );
  assert.equal(
    computeEffectiveDailyLimit({
      dailyLimit: 50,
      warmupEnabled: true,
      warmupStartDate: '2026-12-02',
      warmupBaseLimit: 10,
      warmupDailyIncrement: 5,
      today: '2026-12-05',
    }),
    25
  );
  assert.equal(
    computeEffectiveDailyLimit({
      dailyLimit: 50,
      warmupEnabled: true,
      warmupStartDate: '2026-12-02',
      warmupBaseLimit: 10,
      warmupDailyIncrement: 5,
      today: '2026-12-25',
    }),
    50
  );

  // Daytime window 09:00 - 19:00
  assert.equal(isWithinSendWindow('09:00', '19:00', new Date(2026, 11, 2, 10, 30)), true);
  assert.equal(isWithinSendWindow('09:00', '19:00', new Date(2026, 11, 2, 21, 0)), false);

  // Overnight window 22:00 - 06:00
  assert.equal(isWithinSendWindow('22:00', '06:00', new Date(2026, 11, 2, 23, 15)), true);
  assert.equal(isWithinSendWindow('22:00', '06:00', new Date(2026, 11, 2, 3, 0)), true);
  assert.equal(isWithinSendWindow('22:00', '06:00', new Date(2026, 11, 2, 12, 0)), false);
});

test('classifies IMAP bounce DSNs and unsubscribe replies accurately', () => {
  const bounce = classifyImapMessage({
    fromAddress: 'mailer-daemon@googlemail.com',
    subject: 'Delivery Status Notification (Failure)',
    bodyText:
      '550 5.1.1 The email account does not exist.\nFinal-Recipient: rfc822; missing@example.com',
    senderEmail: 'me@gmail.com',
  });
  assert.equal(bounce.kind, 'bounce');
  assert.deepEqual(bounce.emails, ['missing@example.com']);

  const unsub = classifyImapMessage({
    fromAddress: 'Person@Example.org',
    subject: 'Re: Promo',
    bodyText: 'Please unsubscribe me from future emails.',
    senderEmail: 'me@gmail.com',
  });
  assert.equal(unsub.kind, 'unsubscribe');
  assert.deepEqual(unsub.emails, ['person@example.org']);
});

test('enforces passcode auth, generates QR SVG, promotes scheduled campaigns, and skips cooldown duplicates', async () => {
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
    // 1. Enable passcode lock and verify 401 guard + cookie login
    const setRes = await fetch(`${baseUrl}/api/auth/passcode`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'secret123' }),
    });
    assert.equal(setRes.status, 200);

    const blocked = await fetch(`${baseUrl}/api/campaigns`);
    assert.equal(blocked.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passcode: 'secret123' }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    assert.ok(cookie.includes('bulkmail_session='));

    const authHeaders = {
      'Content-Type': 'application/json',
      Cookie: cookie,
    };

    // 2. QR SVG endpoint
    const qr = await fetch(
      `${baseUrl}/api/system/qr?url=${encodeURIComponent('http://192.168.1.254:3000')}`,
      { headers: { Cookie: cookie } }
    ).then((r) => r.json());
    assert.ok(qr.svg.includes('<svg'));

    // 3. Create sender & recipient list
    await fetch(`${baseUrl}/api/senders`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Warm Sender',
        email: 'warm@example.com',
        providerPreset: 'custom',
        smtpHost: 'smtp.example.com',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: 'warm@example.com',
        smtpPass: 'pw',
        dailyLimit: 50,
        warmupEnabled: true,
        warmupBaseLimit: 10,
        warmupDailyIncrement: 5,
        minDelaySec: 1,
        maxDelaySec: 1,
      }),
    });

    const listFd = new FormData();
    listFd.append('listName', 'Shared List');
    listFd.append('rawText', 'alice@example.com');
    listFd.append('filename', 'shared.txt');
    const listRes = await fetch(`${baseUrl}/api/lists/import`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: listFd,
    }).then((r) => r.json());

    // Campaign 1 sends to alice@example.com
    await fetch(`${baseUrl}/api/campaigns`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'First Blast',
        listId: listRes.list.id,
        subjectTemplate: 'First',
        bodyTextTemplate: 'Hi',
        bodyHtmlTemplate: '',
        bodySourceType: 'editor',
        aiMode: 'none',
        protectedTokens: [],
        senderIds: [],
        includeUnsubscribe: false,
        startImmediately: true,
      }),
    });
    await worker.waitForIdle();
    assert.equal(transport.sentMessages.length, 1);

    // Wait past 1s sender cooldown
    await new Promise((r) => setTimeout(r, 1100));

    // Campaign 2 with dedupeDays=7 must skip alice@example.com!
    const camp2 = await fetch(`${baseUrl}/api/campaigns`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Cooldown Blast',
        listId: listRes.list.id,
        subjectTemplate: 'Second',
        bodyTextTemplate: 'Hi again',
        bodyHtmlTemplate: '',
        bodySourceType: 'editor',
        aiMode: 'none',
        protectedTokens: [],
        senderIds: [],
        includeUnsubscribe: false,
        dedupeDays: 7,
        startImmediately: true,
      }),
    }).then((r) => r.json());

    await worker.waitForIdle();
    await worker.tick();
    await worker.waitForIdle();

    const camp2Done = await fetch(`${baseUrl}/api/campaigns/${camp2.id}`, {
      headers: { Cookie: cookie },
    }).then((r) => r.json());
    assert.equal(camp2Done.skippedCount, 1);
    assert.equal(camp2Done.sentCount, 0);
    assert.equal(transport.sentMessages.length, 1);

    // Scheduled campaign in future stays 'scheduled' until due time passes
    const futureIso = new Date(Date.now() + 600_000).toISOString();
    const schedCamp = await fetch(`${baseUrl}/api/campaigns`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Future Scheduled',
        listId: listRes.list.id,
        subjectTemplate: 'Future',
        bodyTextTemplate: 'Later',
        bodyHtmlTemplate: '',
        bodySourceType: 'editor',
        aiMode: 'none',
        protectedTokens: [],
        senderIds: [],
        includeUnsubscribe: false,
        scheduledAt: futureIso,
        startImmediately: true,
      }),
    }).then((r) => r.json());
    assert.equal(schedCamp.status, 'scheduled');

    await worker.tick();
    const stillScheduled = await fetch(`${baseUrl}/api/campaigns/${schedCamp.id}`, {
      headers: { Cookie: cookie },
    }).then((r) => r.json());
    assert.equal(stillScheduled.status, 'scheduled');

    // Move scheduled_at to past and tick -> worker promotes and sends
    db.db
      .prepare('UPDATE campaigns SET scheduled_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 5000).toISOString(), schedCamp.id);
    await worker.tick();
    await worker.waitForIdle();

    assert.equal(transport.sentMessages.length, 2);
  } finally {
    worker.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});

test('detects Gmail threaded Address not found / NXDOMAIN bounce without false positives on Message-IDs', () => {
  const gmailBounce = classifyImapMessage({
    fromAddress: 'mailer-daemon@googlemail.com',
    subject: 'Re: વિદ્યાર્થીઓ માટે નાટ્ય કાર્યક્રમ, સ્પોન્સરશિપના વિકલ્પ સાથે!',
    bodyText: [
      'Message-ID: <CAxYz123@mail.gmail.com>',
      'References: <CAM99@mx.google.com>',
      '',
      'Address not found',
      "Your message wasn't delivered to deannursingedu@cushahnursing.org because the domain cushahnursing.org couldn't be found.",
      'DNS Error: DNS type \'mx\' lookup of cushahnursing.org responded with code NXDOMAIN',
      'Domain name not found: cushahnursing.org',
    ].join('\n'),
    senderEmail: 'myclub@gmail.com',
  });

  assert.equal(gmailBounce.kind, 'bounce');
  assert.deepEqual(gmailBounce.emails, ['deannursingedu@cushahnursing.org']);

  // Quoted-printable wrapped recipient header
  const qpBounce = classifyImapMessage({
    fromAddress: 'mailer-daemon@googlemail.com',
    subject: 'Re: Campaign update',
    bodyText:
      "Address not found\nFinal-Recipient: rfc822; long.name=\r\n@dead-school.org\nNXDOMAIN",
    senderEmail: 'myclub@gmail.com',
  });
  assert.equal(qpBounce.kind, 'bounce');
  assert.deepEqual(qpBounce.emails, ['long.name@dead-school.org']);
});

test('verifyEmailDomainsMx isolates NXDOMAIN/dead domains from timeouts and marks DB rows/draft jobs invalid', async () => {
  const makeErr = (code: string) => {
    const err = new Error(code) as Error & { code?: string };
    err.code = code;
    return err;
  };

  const mxResult = await verifyEmailDomainsMx(
    [
      'alice@gmail.com',
      'dean@cushahnursing.org',
      'bob@cushahnursing.org',
      'info@fallback-a.test',
      'dead@nomx.test',
      'slow@flaky.test',
    ],
    {
      resolver: {
        resolveMx: async (domain) => {
          if (domain === 'cushahnursing.org') throw makeErr('ENOTFOUND');
          if (domain === 'fallback-a.test') throw makeErr('ENODATA');
          if (domain === 'nomx.test') throw makeErr('ENODATA');
          if (domain === 'flaky.test') throw makeErr('ETIMEOUT');
          return [{ exchange: `mx.${domain}`, priority: 10 }];
        },
        resolve4: async (domain) => {
          if (domain === 'fallback-a.test') return ['93.184.216.34'];
          if (domain === 'nomx.test') throw makeErr('ENODATA');
          throw makeErr('ENOTFOUND');
        },
        resolve6: async (domain) => {
          if (domain === 'nomx.test') throw makeErr('ENODATA');
          throw makeErr('ENODATA');
        },
      },
    }
  );

  // gmail.com short-circuits as known webmail + 4 custom domains checked (deduplicated)
  assert.equal(mxResult.checkedDomains, 5);
  assert.equal(mxResult.timeoutDomains, 1);
  assert.equal(mxResult.deadDomains.size, 2);
  assert.ok(mxResult.deadDomains.get('cushahnursing.org')?.includes('ENOTFOUND'));
  assert.ok(mxResult.deadDomains.get('nomx.test')?.includes('no MX/A'));
  assert.equal(mxResult.deadDomains.has('fallback-a.test'), false);
  assert.equal(mxResult.deadDomains.has('flaky.test'), false);

  const db = new AppDatabase(':memory:');
  try {
    const list = db.createRecipientList('School List', 'schools.csv', ['email', 'name'], [
      { email: 'alice@gmail.com', name: 'Alice', variables: {}, isValid: true },
      { email: 'dean@cushahnursing.org', name: 'Dean', variables: {}, isValid: true },
      { email: 'dead@nomx.test', name: 'Dead', variables: {}, isValid: true },
    ]);
    const camp = db.createCampaign({
      name: 'Draft Cleanup Check',
      listId: list.id,
      subjectTemplate: 'Hi',
      bodyHtmlTemplate: '',
      bodyTextTemplate: 'Body',
      bodySourceType: 'editor',
      aiMode: 'none',
      protectedTokens: [],
      senderIds: [],
      includeUnsubscribe: false,
      startImmediately: false,
    });
    assert.equal(camp.pendingCount, 3);

    const marked = db.markDeadDomainsInvalid(list.id, mxResult.deadDomains)!;
    assert.equal(marked.deadRecipients.length, 2);
    assert.equal(marked.list.validCount, 1);

    const updatedRows = db.getRecipientsByList(list.id);
    const deanRow = updatedRows.find((r) => r.email === 'dean@cushahnursing.org')!;
    assert.equal(deanRow.isValid, false);
    assert.ok(deanRow.qualityWarning?.includes('ENOTFOUND'));

    const updatedCamp = db.getCampaign(camp.id)!;
    assert.equal(updatedCamp.pendingCount, 1);
    assert.equal(updatedCamp.skippedCount, 2);
  } finally {
    db.close();
  }
});
