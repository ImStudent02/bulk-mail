import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { Express, NextFunction, Request, Response } from 'express';
import multer from 'multer';
import QRCode from 'qrcode';
import { lintCampaignContent } from '../shared/contentLint';
import { buildRecipientsCsv, CleanExportRecipientRow } from '../shared/csv';
import {
  AIConfigUpdateInput,
  AIMode,
  AttachmentRef,
  CampaignCreateInput,
  CampaignUpdateInput,
  CampaignVariant,
  SenderUpsertInput,
} from '../shared/types';
import { LocalLlamaManager } from './ai/llamaManager';
import {
  createAIProvider,
  generateVariantPool,
  prepareEmailContent,
} from './ai/providers';
import {
  createSessionToken,
  extractSessionCookie,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from './auth';
import { AppDatabase, InternalSenderRecord } from './db';
import { checkSenderDomainDns, verifyEmailDomainsMx } from './deliverability/dnsCheck';
import { syncSenderImapInbox } from './deliverability/imapSync';
import {
  removeUnreferencedAttachments,
  resolveAttachmentFiles,
  saveUploadedAttachment,
} from './mailer/attachments';
import { MailTransport } from './mailer/smtpMailer';
import { getLanUrls } from './network';
import { parseEmailBodyFile, textToCleanHtml } from './parsers/bodyParser';
import { parseRecipientListInput } from './parsers/listParser';
import { SENDER_PRESETS } from './presets';
import { CampaignWorker } from './worker/campaignWorker';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

export interface AppDependencies {
  db: AppDatabase;
  transport: MailTransport;
  worker: CampaignWorker;
  port: number;
  clientDistDir?: string;
  uploadsDir?: string;
  llamaManager?: LocalLlamaManager;
}

function parseIdParam(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function sendCsvDownload(
  res: Response,
  rawBaseName: string,
  suffix: string,
  columns: string[],
  rows: CleanExportRecipientRow[],
  excludedCount: number
): void {
  const safeName = rawBaseName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const filename = `${safeName || 'recipients'}-${suffix}.csv`;
  const csv = buildRecipientsCsv(columns, rows);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('X-Export-Count', String(rows.length));
  res.setHeader('X-Excluded-Count', String(excludedCount));
  res.send(csv);
}

function readAppVersion(): string {
  const candidates = [
    path.resolve(process.cwd(), 'package.json'),
    path.resolve(__dirname, '..', '..', 'package.json'),
    path.resolve(__dirname, '..', 'package.json'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as { version?: string };
        if (parsed.version) return parsed.version;
      }
    } catch {
      // ignore invalid package.json
    }
  }
  return '0.3.0';
}

export function createApp(deps: AppDependencies): Express {
  const { db, transport, worker, port } = deps;
  const appVersion = readAppVersion();
  const uploadsDir = deps.uploadsDir || path.resolve(process.cwd(), 'uploads');
  const llamaManager = deps.llamaManager ?? new LocalLlamaManager();
  const sessionSecret = db.getOrCreateSessionSecret();
  const app = express();

  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));

  const isAuthenticatedRequest = (req: Request): boolean => {
    if (!db.isPasscodeEnabled()) return true;
    const token = extractSessionCookie(req);
    return verifySessionToken(token, sessionSecret);
  };

  // -------------------- Auth & Health (Always reachable) --------------------

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, version: appVersion, timestamp: new Date().toISOString() });
  });

  app.get('/api/auth/status', (req, res) => {
    res.json({
      passcodeEnabled: db.isPasscodeEnabled(),
      authenticated: isAuthenticatedRequest(req),
    });
  });

  app.post('/api/auth/login', (req, res) => {
    if (!db.isPasscodeEnabled()) {
      res.json({ ok: true, authenticated: true });
      return;
    }
    const passcode = String(req.body?.passcode ?? '');
    if (!db.verifyPasscode(passcode)) {
      res.status(401).json({ error: 'Incorrect passcode.' });
      return;
    }
    const token = createSessionToken(sessionSecret);
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 86400}`
    );
    res.json({ ok: true, authenticated: true });
  });

  app.post('/api/auth/logout', (_req, res) => {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
    );
    res.json({ ok: true });
  });

  // Passcode guard for all other /api routes except public unsubscribe
  app.use('/api', (req, res, next) => {
    if (req.path === '/unsubscribe') {
      next();
      return;
    }
    if (!isAuthenticatedRequest(req)) {
      res.status(401).json({ error: 'Passcode required' });
      return;
    }
    next();
  });

  app.put('/api/auth/passcode', (req, res) => {
    const rawPasscode = req.body?.passcode;
    const nextPasscode =
      typeof rawPasscode === 'string' && rawPasscode.trim() !== ''
        ? rawPasscode.trim()
        : null;

    if (nextPasscode && nextPasscode.length < 4) {
      res.status(400).json({ error: 'Passcode must be at least 4 characters.' });
      return;
    }

    db.setPasscode(nextPasscode);
    if (nextPasscode) {
      const token = createSessionToken(sessionSecret);
      res.setHeader(
        'Set-Cookie',
        `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 86400}`
      );
    } else {
      res.setHeader(
        'Set-Cookie',
        `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
      );
    }
    res.json({ passcodeEnabled: db.isPasscodeEnabled() });
  });

  // -------------------- System, QR & LAN Status --------------------

  app.get('/api/system/status', (_req, res) => {
    const senders = db.listSenders();
    const campaigns = db.listCampaigns();
    const enabledSenders = senders.filter((s) => s.enabled);
    res.json({
      globalPaused: db.isGlobalPaused(),
      workerRunning: worker.isRunning(),
      activeCampaigns: campaigns.filter((c) => c.status === 'running').length,
      scheduledCampaigns: campaigns.filter((c) => c.status === 'scheduled').length,
      enabledSenders: enabledSenders.length,
      totalSentToday: senders.reduce((sum, s) => sum + s.sentToday, 0),
      totalDailyCapacity: enabledSenders.reduce(
        (sum, s) => sum + s.effectiveDailyLimit,
        0
      ),
      passcodeEnabled: db.isPasscodeEnabled(),
      lanUrls: getLanUrls(port),
      port,
    });
  });

  app.get('/api/system/qr', async (req, res) => {
    const targetUrl = String(req.query.url ?? '').trim();
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
      res.status(400).json({ error: 'Valid http(s) URL is required.' });
      return;
    }
    try {
      const svg = await QRCode.toString(targetUrl, {
        type: 'svg',
        margin: 1,
        width: 220,
      });
      res.json({ url: targetUrl, svg });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate QR code',
      });
    }
  });

  app.post('/api/system/pause', (req, res) => {
    const paused = Boolean(req.body?.paused);
    db.setGlobalPaused(paused);
    if (!paused) {
      void worker.tick();
    }
    res.json({ globalPaused: db.isGlobalPaused() });
  });

  app.get('/api/presets', (_req, res) => {
    res.json(SENDER_PRESETS);
  });

  // -------------------- Sender Control Panel --------------------

  app.get('/api/senders', (_req, res) => {
    res.json(db.listSenders());
  });

  app.post('/api/senders', (req, res) => {
    const body = req.body as Partial<SenderUpsertInput>;
    if (!body.email || !body.smtpHost || !body.smtpUser || !body.smtpPass) {
      res.status(400).json({
        error: 'email, smtpHost, smtpUser, and smtpPass are required.',
      });
      return;
    }

    const created = db.createSender({
      name: body.name?.trim() || body.email.trim(),
      email: body.email,
      replyTo: body.replyTo ?? '',
      providerPreset: body.providerPreset ?? 'custom',
      smtpHost: body.smtpHost,
      smtpPort: Number(body.smtpPort) || 587,
      smtpSecure: Boolean(body.smtpSecure),
      smtpUser: body.smtpUser,
      smtpPass: body.smtpPass,
      dailyLimit: Number(body.dailyLimit) || 50,
      warmupEnabled: Boolean(body.warmupEnabled),
      warmupBaseLimit: Number(body.warmupBaseLimit) || 10,
      warmupDailyIncrement: Number(body.warmupDailyIncrement) || 5,
      imapHost: body.imapHost ?? '',
      imapPort: Number(body.imapPort) || 993,
      imapSecure: body.imapSecure !== false,
      minDelaySec: Number(body.minDelaySec) || 15,
      maxDelaySec: Number(body.maxDelaySec) || 45,
      enabled: body.enabled ?? true,
    });
    res.status(201).json(created);
  });

  app.put('/api/senders/:id', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid sender ID' });
      return;
    }
    const updated = db.updateSender(id, req.body as Partial<SenderUpsertInput>);
    if (!updated) {
      res.status(404).json({ error: 'Sender not found' });
      return;
    }
    res.json(updated);
  });

  app.post('/api/senders/:id/toggle', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid sender ID' });
      return;
    }
    const existing = db.getInternalSender(id);
    if (!existing) {
      res.status(404).json({ error: 'Sender not found' });
      return;
    }
    const nextEnabled =
      req.body?.enabled !== undefined ? Boolean(req.body.enabled) : !existing.enabled;
    const updated = db.setSenderEnabled(id, nextEnabled);
    if (nextEnabled) void worker.tick();
    res.json(updated);
  });

  app.post('/api/senders/:id/reset-counter', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid sender ID' });
      return;
    }
    const updated = db.resetSenderCounter(id);
    if (!updated) {
      res.status(404).json({ error: 'Sender not found' });
      return;
    }
    res.json(updated);
  });

  app.post('/api/senders/:id/test', async (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid sender ID' });
      return;
    }
    const sender = db.getInternalSender(id);
    if (!sender) {
      res.status(404).json({ error: 'Sender not found' });
      return;
    }
    const result = await transport.verify(sender);
    if (!result.ok) {
      db.recordSenderError(sender.id, result.message, 10);
    } else {
      db.setSenderEnabled(sender.id, sender.enabled);
    }
    res.json(result);
  });

  app.post('/api/senders/test-connection', async (req, res) => {
    const b = req.body as Partial<SenderUpsertInput> & { id?: number };
    let pass = b.smtpPass ?? '';
    if (!pass && b.id) {
      pass = db.getInternalSender(b.id)?.smtpPass ?? '';
    }
    if (!b.smtpHost || !b.smtpUser || !pass) {
      res.status(400).json({
        ok: false,
        message: 'SMTP Host, Username, and Password are required to test connection.',
      });
      return;
    }
    const tempSender: InternalSenderRecord = {
      id: b.id ?? 0,
      name: b.name || b.email || 'Test Sender',
      email: b.email || b.smtpUser,
      replyTo: b.replyTo || '',
      providerPreset: b.providerPreset || 'custom',
      smtpHost: b.smtpHost,
      smtpPort: Number(b.smtpPort) || 587,
      smtpSecure: Boolean(b.smtpSecure),
      smtpUser: b.smtpUser,
      smtpPass: pass,
      hasPassword: true,
      dailyLimit: 50,
      effectiveDailyLimit: 50,
      warmupEnabled: false,
      warmupStartDate: null,
      warmupBaseLimit: 10,
      warmupDailyIncrement: 5,
      imapHost: b.imapHost || '',
      imapPort: Number(b.imapPort) || 993,
      imapSecure: b.imapSecure !== false,
      lastImapSyncAt: null,
      sentToday: 0,
      sentTodayDate: '',
      minDelaySec: 15,
      maxDelaySec: 45,
      enabled: true,
      status: 'idle',
      lastError: null,
      lastSentAt: null,
      cooldownUntil: null,
      createdAt: '',
    };
    const result = await transport.verify(tempSender);
    res.json(result);
  });

  app.get('/api/senders/:id/dns-check', async (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid sender ID' });
      return;
    }
    const sender = db.getInternalSender(id);
    if (!sender) {
      res.status(404).json({ error: 'Sender not found' });
      return;
    }
    try {
      const result = await checkSenderDomainDns(sender.email);
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'DNS lookup failed',
      });
    }
  });

  app.post('/api/senders/:id/sync-imap', async (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid sender ID' });
      return;
    }
    const sender = db.getInternalSender(id);
    if (!sender) {
      res.status(404).json({ error: 'Sender not found' });
      return;
    }
    const result = await syncSenderImapInbox(sender, db);
    res.json(result);
  });

  app.post('/api/deliverability/dns-check', async (req, res) => {
    const email = String(req.body?.email ?? '').trim();
    if (!email) {
      res.status(400).json({ error: 'Email or domain is required.' });
      return;
    }
    try {
      const result = await checkSenderDomainDns(email);
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'DNS lookup failed',
      });
    }
  });

  app.post('/api/deliverability/lint', (req, res) => {
    const { subject, bodyText, bodyHtml, listId, includeUnsubscribe, attachments } =
      req.body ?? {};
    const list = listId ? db.getRecipientList(Number(listId)) : null;
    const warnings = lintCampaignContent({
      subject: String(subject ?? ''),
      bodyText: String(bodyText ?? ''),
      bodyHtml: String(bodyHtml ?? ''),
      availableColumns: list?.columns ?? [],
      includeUnsubscribe: Boolean(includeUnsubscribe ?? true),
      attachments: Array.isArray(attachments) ? (attachments as AttachmentRef[]) : [],
    });
    res.json({ warnings });
  });

  app.delete('/api/senders/:id', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid sender ID' });
      return;
    }
    const deleted = db.deleteSender(id);
    if (!deleted) {
      res.status(404).json({ error: 'Sender not found' });
      return;
    }
    res.json({ ok: true });
  });

  // -------------------- Recipient Lists (Excel / CSV / TXT / Paste) --------------------

  app.get('/api/lists', (_req, res) => {
    res.json(db.listRecipientLists());
  });

  app.get('/api/lists/:id/recipients', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid list ID' });
      return;
    }
    const list = db.getRecipientList(id);
    if (!list) {
      res.status(404).json({ error: 'List not found' });
      return;
    }
    const limit = Math.min(25000, Math.max(10, Number(req.query.limit) || 10000));
    res.json({ list, recipients: db.getRecipientsByList(id, limit) });
  });

  app.put('/api/lists/:listId/recipients/:recipientId', (req, res) => {
    const listId = parseIdParam(req.params.listId);
    const recipientId = parseIdParam(req.params.recipientId);
    if (!listId || !recipientId) {
      res.status(400).json({ error: 'Invalid list or recipient ID' });
      return;
    }
    try {
      const email =
        typeof req.body?.email === 'string' ? req.body.email : undefined;
      const name = typeof req.body?.name === 'string' ? req.body.name : undefined;
      const updated = db.updateRecipient(listId, recipientId, { email, name });
      if (!updated) {
        res.status(404).json({ error: 'Recipient not found' });
        return;
      }
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update recipient',
      });
    }
  });

  app.delete('/api/lists/:listId/recipients/:recipientId', (req, res) => {
    const listId = parseIdParam(req.params.listId);
    const recipientId = parseIdParam(req.params.recipientId);
    if (!listId || !recipientId) {
      res.status(400).json({ error: 'Invalid list or recipient ID' });
      return;
    }
    const deleted = db.deleteRecipient(listId, recipientId);
    if (!deleted) {
      res.status(404).json({ error: 'Recipient not found' });
      return;
    }
    res.json(deleted);
  });

  app.post('/api/lists/:listId/recipients/bulk-delete', (req, res) => {
    const listId = parseIdParam(req.params.listId);
    if (!listId) {
      res.status(400).json({ error: 'Invalid list ID' });
      return;
    }
    const recipientIds = Array.isArray(req.body?.recipientIds)
      ? req.body.recipientIds.map((v: unknown) => Number(v))
      : [];
    const result = db.deleteRecipientsBulk(listId, recipientIds);
    if (!result) {
      res.status(404).json({ error: 'List not found' });
      return;
    }
    res.json(result);
  });

  app.post('/api/lists/:listId/recipients/bulk-update', (req, res) => {
    const listId = parseIdParam(req.params.listId);
    if (!listId) {
      res.status(400).json({ error: 'Invalid list ID' });
      return;
    }
    const rawUpdates = Array.isArray(req.body?.updates) ? req.body.updates : [];
    const updates = rawUpdates
      .filter((u: unknown): u is Record<string, unknown> => Boolean(u && typeof u === 'object'))
      .map((u: Record<string, unknown>) => ({
        id: Number(u.id),
        email: typeof u.email === 'string' ? u.email : undefined,
        name: typeof u.name === 'string' ? u.name : undefined,
      }));
    try {
      const result = db.updateRecipientsBulk(listId, updates);
      if (!result) {
        res.status(404).json({ error: 'List not found' });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update recipients',
      });
    }
  });

  app.post('/api/lists/preview', upload.single('file'), (req, res) => {
    try {
      const suppressedSet = new Set(
        db.listSuppressions().map((s) => s.email.toLowerCase())
      );
      const parsed = parseRecipientListInput({
        buffer: req.file?.buffer,
        rawText: typeof req.body?.rawText === 'string' ? req.body.rawText : undefined,
        filename: req.file?.originalname || req.body?.filename || 'pasted-list.txt',
        selectedSheet:
          typeof req.body?.selectedSheet === 'string' ? req.body.selectedSheet : undefined,
        emailColumnOverride:
          typeof req.body?.emailColumn === 'string' ? req.body.emailColumn : undefined,
        nameColumnOverride:
          typeof req.body?.nameColumn === 'string' ? req.body.nameColumn : undefined,
        suppressedEmails: suppressedSet,
      });
      res.json(parsed.preview);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to parse recipient list',
      });
    }
  });

  app.post('/api/lists/import', upload.single('file'), (req, res) => {
    try {
      const suppressedSet = new Set(
        db.listSuppressions().map((s) => s.email.toLowerCase())
      );
      const filename =
        req.file?.originalname || req.body?.filename || 'pasted-list.txt';
      const parsed = parseRecipientListInput({
        buffer: req.file?.buffer,
        rawText: typeof req.body?.rawText === 'string' ? req.body.rawText : undefined,
        filename,
        selectedSheet:
          typeof req.body?.selectedSheet === 'string' ? req.body.selectedSheet : undefined,
        emailColumnOverride:
          typeof req.body?.emailColumn === 'string' ? req.body.emailColumn : undefined,
        nameColumnOverride:
          typeof req.body?.nameColumn === 'string' ? req.body.nameColumn : undefined,
        suppressedEmails: suppressedSet,
      });

      if (parsed.rows.length === 0) {
        res.status(400).json({ error: 'No rows found in uploaded list.' });
        return;
      }

      const listName =
        (typeof req.body?.listName === 'string' && req.body.listName.trim()) ||
        filename.replace(/\.[^.]+$/, '') ||
        'Imported List';

      const created = db.createRecipientList(
        listName,
        filename,
        parsed.preview.columns,
        parsed.rows
      );
      res.status(201).json({ list: created, preview: parsed.preview });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to import recipient list',
      });
    }
  });

  app.delete('/api/lists/:id', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid list ID' });
      return;
    }
    try {
      const deleted = db.deleteRecipientList(id);
      if (!deleted) {
        res.status(404).json({ error: 'List not found' });
        return;
      }
      res.json({ ok: true });
    } catch {
      res.status(409).json({
        error: 'Cannot delete this list because a campaign references it. Delete the campaign first.',
      });
    }
  });

  app.post('/api/lists/:id/verify-domains', async (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid list ID' });
      return;
    }
    const existing = db.getRecipientList(id);
    if (!existing) {
      res.status(404).json({ error: 'List not found' });
      return;
    }

    try {
      const recipients = db.getRecipientsByList(id, 50000);
      const validEmails = recipients.filter((r) => r.isValid).map((r) => r.email);
      const mxResult = await verifyEmailDomainsMx(validEmails);
      const updated = db.markDeadDomainsInvalid(id, mxResult.deadDomains)!;
      res.json({
        list: updated.list,
        checkedDomains: mxResult.checkedDomains,
        deadDomainCount: mxResult.deadDomains.size,
        deadRecipientCount: updated.deadRecipients.length,
        timeoutDomains: mxResult.timeoutDomains,
        deadRecipients: updated.deadRecipients,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Domain verification failed',
      });
    }
  });

  app.get('/api/lists/:id/export', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid list ID' });
      return;
    }
    const rawMode = String(req.query.mode ?? 'clean');
    const mode: 'clean' | 'all' | 'invalid' =
      rawMode === 'all' || rawMode === 'invalid' ? rawMode : 'clean';
    const exported = db.exportCleanedListRows(id, mode);
    if (!exported) {
      res.status(404).json({ error: 'List not found' });
      return;
    }
    const excludedCount = Math.max(0, exported.counts.total - exported.counts.exported);
    const suffix = mode === 'clean' ? 'cleaned' : mode;
    sendCsvDownload(
      res,
      exported.list.name,
      suffix,
      exported.columns,
      exported.rows,
      excludedCount
    );
  });

  // -------------------- Email Body File Parser & Templates (50-50) --------------------

  app.post('/api/body/parse', upload.single('file'), async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Please upload a .docx, .html, .md, or .txt file.' });
      return;
    }
    try {
      const parsed = await parseEmailBodyFile(req.file.buffer, req.file.originalname);
      res.json(parsed);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to parse email body file',
      });
    }
  });

  app.get('/api/templates', (_req, res) => {
    res.json(db.listTemplates());
  });

  app.post('/api/templates', (req, res) => {
    const { name, subject, bodyHtml, bodyText, sourceType, sourceFilename } = req.body ?? {};
    if (!name || !subject) {
      res.status(400).json({ error: 'Template name and subject are required.' });
      return;
    }
    const text = String(bodyText ?? '').trim();
    const html = String(bodyHtml ?? '').trim() || textToCleanHtml(text);
    const created = db.createTemplate({
      name: String(name),
      subject: String(subject),
      bodyHtml: html,
      bodyText: text,
      sourceType: sourceType ?? 'editor',
      sourceFilename: sourceFilename ?? null,
    });
    res.status(201).json(created);
  });

  app.delete('/api/templates/:id', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid template ID' });
      return;
    }
    const deleted = db.deleteTemplate(id);
    if (!deleted) {
      res.status(404).json({ error: 'Template not found' });
      return;
    }
    res.json({ ok: true });
  });

  // -------------------- Email Attachments (Multiple Optional) --------------------

  app.post('/api/attachments', upload.array('files', 10), (req, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Select one or more files to attach.' });
      return;
    }
    try {
      const attachments = files.map((file) =>
        saveUploadedAttachment(uploadsDir, {
          originalname: file.originalname,
          mimetype: file.mimetype,
          buffer: file.buffer,
          size: file.size,
        })
      );
      res.status(201).json({ attachments });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to save attachments',
      });
    }
  });

  app.delete('/api/attachments/:storedName', (req, res) => {
    const storedName = String(req.params.storedName ?? '');
    const safeStored = path.basename(storedName);
    if (!safeStored || safeStored !== storedName) {
      res.status(400).json({ error: 'Invalid attachment name' });
      return;
    }
    if (db.getReferencedAttachmentStoredNames().has(safeStored)) {
      res.json({ ok: true, retained: true });
      return;
    }
    const fullPath = path.join(uploadsDir, safeStored);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
    res.json({ ok: true });
  });

  // -------------------- Pluggable AI Layer --------------------

  app.get('/api/ai/config', (_req, res) => {
    res.json(db.getPublicAIConfig());
  });

  app.put('/api/ai/config', (req, res) => {
    const updated = db.updateAIConfig(req.body as AIConfigUpdateInput);
    res.json(updated);
  });

  app.post('/api/ai/test', async (req, res) => {
    const existing = db.getInternalAIConfig();
    const override = (req.body ?? {}) as Partial<AIConfigUpdateInput>;
    const merged = {
      ...existing,
      mode: (override.mode ?? existing.mode) as AIMode,
      providerName: override.providerName ?? existing.providerName,
      endpointUrl: override.endpointUrl ?? existing.endpointUrl,
      model: override.model ?? existing.model,
      apiKey: override.apiKey ? override.apiKey : existing.apiKey,
      systemPrompt: override.systemPrompt ?? existing.systemPrompt,
      temperature: override.temperature ?? existing.temperature,
    };
    const provider = createAIProvider(merged.mode, merged);
    const result = await provider.testConnection();
    res.json(result);
  });

  app.post('/api/ai/preview', async (req, res) => {
    try {
      const {
        subjectTemplate,
        bodyHtmlTemplate,
        bodyTextTemplate,
        aiMode,
        protectedTokens,
        variants,
        sampleVariables,
        recipientEmail,
        includeUnsubscribe,
        count,
      } = req.body ?? {};

      const aiConfig = db.getInternalAIConfig();
      const mode: AIMode = aiMode ?? aiConfig.mode;
      const sampleCount = Math.min(3, Math.max(1, Number(count) || 2));
      const baseVars = (sampleVariables ?? { name: 'Alex', company: 'Acme Co' }) as Record<
        string,
        string
      >;
      const tokens = Array.isArray(protectedTokens)
        ? protectedTokens.map(String)
        : [];
      const variantList = Array.isArray(variants)
        ? (variants as CampaignVariant[])
        : [];

      const previews = [];
      for (let i = 0; i < sampleCount; i++) {
        const result = await prepareEmailContent({
          subjectTemplate: String(subjectTemplate ?? ''),
          bodyHtmlTemplate: String(bodyHtmlTemplate ?? ''),
          bodyTextTemplate: String(bodyTextTemplate ?? ''),
          variables: baseVars,
          recipientEmail: String(recipientEmail || 'preview@example.com'),
          protectedTokens: tokens,
          variants: variantList,
          aiMode: mode,
          aiConfig,
          includeUnsubscribe: Boolean(includeUnsubscribe),
        });
        previews.push(result);
      }

      res.json({ previews });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Preview generation failed',
      });
    }
  });

  app.post('/api/ai/generate-variants', async (req, res) => {
    const {
      subjectTemplate,
      bodyHtmlTemplate,
      bodyTextTemplate,
      protectedTokens,
      listId,
      generatorMode,
      count,
      stream,
    } = req.body ?? {};

    const aiConfig = db.getInternalAIConfig();
    const list = listId ? db.getRecipientList(Number(listId)) : null;
    const genMode =
      generatorMode === 'spintax' ||
      generatorMode === 'ollama' ||
      generatorMode === 'openai_compatible'
        ? generatorMode
        : undefined;
    const targetCount = Number(count) || 5;

    if (!stream) {
      try {
        const variants = await generateVariantPool({
          subjectTemplate: String(subjectTemplate ?? ''),
          bodyHtmlTemplate: String(bodyHtmlTemplate ?? ''),
          bodyTextTemplate: String(bodyTextTemplate ?? ''),
          protectedTokens: Array.isArray(protectedTokens)
            ? protectedTokens.map(String)
            : [],
          availableColumns: list?.columns ?? [],
          aiConfig,
          generatorMode: genMode,
          count: targetCount,
        });
        res.json({ variants });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error ? err.message : 'Failed to generate campaign variants',
        });
      }
      return;
    }

    const controller = new AbortController();
    const abortStream = () => controller.abort();
    req.on('aborted', abortStream);
    res.on('close', () => {
      if (!res.writableEnded) abortStream();
    });

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeChunk = (payload: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`${JSON.stringify(payload)}\n`);
      }
    };

    try {
      const variants = await generateVariantPool({
        subjectTemplate: String(subjectTemplate ?? ''),
        bodyHtmlTemplate: String(bodyHtmlTemplate ?? ''),
        bodyTextTemplate: String(bodyTextTemplate ?? ''),
        protectedTokens: Array.isArray(protectedTokens)
          ? protectedTokens.map(String)
          : [],
        availableColumns: list?.columns ?? [],
        aiConfig,
        generatorMode: genMode,
        count: targetCount,
        signal: controller.signal,
        onVariant: (variant, current, total) => {
          writeChunk({ type: 'variant', variant, current, total });
        },
      });
      writeChunk({ type: 'done', count: variants.length });
    } catch (err) {
      writeChunk({
        type: 'error',
        error:
          err instanceof Error ? err.message : 'Failed to generate campaign variants',
      });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // -------------------- Local llama.cpp Server Manager --------------------

  app.get('/api/ai/llama/status', (_req, res) => {
    res.json(llamaManager.getStatus());
  });

  app.post('/api/ai/llama/start', async (req, res) => {
    try {
      const { modelRelativePath, port: llamaPort, ctxSize, threads, autoApplyConfig } =
        req.body ?? {};
      const status = await llamaManager.start({
        modelRelativePath:
          typeof modelRelativePath === 'string' && modelRelativePath.trim()
            ? modelRelativePath.trim()
            : undefined,
        port: llamaPort ? Number(llamaPort) : undefined,
        ctxSize: ctxSize ? Number(ctxSize) : undefined,
        threads: threads ? Number(threads) : undefined,
      });

      let aiConfig = db.getPublicAIConfig();
      if (autoApplyConfig !== false) {
        const modelName = status.activeModel
          ? path.basename(status.activeModel)
          : 'local-model';
        aiConfig = db.updateAIConfig({
          mode: 'openai_compatible',
          providerName: 'Local llama.cpp',
          endpointUrl: status.endpointUrl,
          model: modelName,
          clearApiKey: true,
        });
      }

      res.json({ status, aiConfig });
    } catch (err) {
      res.status(400).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to start local llama-server',
        status: llamaManager.getStatus(),
      });
    }
  });

  app.post('/api/ai/llama/stop', async (_req, res) => {
    const status = await llamaManager.stop();
    res.json({ status });
  });

  // -------------------- Campaigns & Queue Control --------------------

  app.get('/api/campaigns', (_req, res) => {
    res.json(db.listCampaigns());
  });

  app.get('/api/campaigns/:id', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid campaign ID' });
      return;
    }
    const campaign = db.getCampaign(id);
    if (!campaign) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    res.json(campaign);
  });

  app.get('/api/campaigns/:id/jobs', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid campaign ID' });
      return;
    }
    const limit = Math.min(10000, Math.max(20, Number(req.query.limit) || 500));
    res.json(db.listCampaignJobs(id, limit));
  });

  app.post('/api/campaigns', (req, res) => {
    try {
      const body = req.body as Partial<CampaignCreateInput>;
      if (!body.name || !body.listId || !body.subjectTemplate) {
        res.status(400).json({
          error: 'Campaign name, recipient list, and subject are required.',
        });
        return;
      }
      const bodyText = String(body.bodyTextTemplate ?? '').trim();
      const bodyHtml = String(body.bodyHtmlTemplate ?? '').trim() || textToCleanHtml(bodyText);
      if (!bodyText && !bodyHtml) {
        res.status(400).json({ error: 'Email body cannot be empty.' });
        return;
      }

      const attachments = Array.isArray(body.attachments)
        ? (body.attachments as AttachmentRef[])
        : [];
      resolveAttachmentFiles(attachments, uploadsDir);

      const variants = Array.isArray(body.variants)
        ? (body.variants as CampaignVariant[])
        : [];
      const aiMode = body.aiMode ?? 'none';

      if (
        body.startImmediately &&
        aiMode === 'variant_pool' &&
        variants.filter((v) => v.approved).length === 0
      ) {
        res.status(400).json({
          error:
            'Variant Pool mode requires at least 1 approved variant before starting.',
        });
        return;
      }

      const created = db.createCampaign({
        name: body.name,
        listId: Number(body.listId),
        subjectTemplate: body.subjectTemplate,
        bodyHtmlTemplate: bodyHtml,
        bodyTextTemplate: bodyText,
        bodySourceType: body.bodySourceType ?? 'editor',
        aiMode,
        protectedTokens: Array.isArray(body.protectedTokens) ? body.protectedTokens : [],
        variants,
        senderIds: Array.isArray(body.senderIds) ? body.senderIds.map(Number) : [],
        attachments,
        includeUnsubscribe: body.includeUnsubscribe ?? true,
        dedupeDays: Number(body.dedupeDays) || 0,
        scheduledAt: body.scheduledAt ?? null,
        sendWindowStart: body.sendWindowStart ?? null,
        sendWindowEnd: body.sendWindowEnd ?? null,
        startImmediately: body.startImmediately ?? false,
      });

      if (created.status === 'running') {
        void worker.tick();
      }
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to create campaign',
      });
    }
  });

  app.put('/api/campaigns/:id', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid campaign ID' });
      return;
    }

    const existing = db.getCampaign(id);
    if (!existing) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }

    try {
      const body = req.body as CampaignUpdateInput;
      const bodyText =
        body.bodyTextTemplate !== undefined
          ? String(body.bodyTextTemplate).trim()
          : existing.bodyTextTemplate;
      const bodyHtml =
        body.bodyHtmlTemplate !== undefined
          ? String(body.bodyHtmlTemplate).trim() || textToCleanHtml(bodyText)
          : existing.bodyHtmlTemplate;

      if (!bodyText && !bodyHtml) {
        res.status(400).json({ error: 'Email body cannot be empty.' });
        return;
      }

      const nextAttachments = Array.isArray(body.attachments)
        ? (body.attachments as AttachmentRef[])
        : existing.attachments;
      resolveAttachmentFiles(nextAttachments, uploadsDir);

      const nextVariants = Array.isArray(body.variants)
        ? (body.variants as CampaignVariant[])
        : existing.variants;
      const nextAiMode = body.aiMode ?? existing.aiMode;

      if (
        body.startImmediately &&
        nextAiMode === 'variant_pool' &&
        nextVariants.filter((v) => v.approved).length === 0
      ) {
        res.status(400).json({
          error:
            'Variant Pool mode requires at least 1 approved variant before starting.',
        });
        return;
      }

      const updated = db.updateCampaign(id, {
        ...body,
        name: body.name !== undefined ? String(body.name) : existing.name,
        listId: body.listId !== undefined ? Number(body.listId) : existing.listId,
        subjectTemplate:
          body.subjectTemplate !== undefined
            ? String(body.subjectTemplate)
            : existing.subjectTemplate,
        bodyHtmlTemplate: bodyHtml,
        bodyTextTemplate: bodyText,
        aiMode: nextAiMode,
        variants: nextVariants,
        senderIds: Array.isArray(body.senderIds)
          ? body.senderIds.map(Number)
          : existing.senderIds,
        attachments: nextAttachments,
      });

      if (!updated) {
        res.status(404).json({ error: 'Campaign not found' });
        return;
      }

      const removedAttachments = existing.attachments.filter(
        (prev) => !nextAttachments.some((next) => next.storedName === prev.storedName)
      );
      if (removedAttachments.length > 0) {
        removeUnreferencedAttachments(
          removedAttachments,
          db.getReferencedAttachmentStoredNames(),
          uploadsDir
        );
      }

      if (updated.status === 'running') {
        void worker.tick();
      }
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update campaign',
      });
    }
  });

  app.post('/api/campaigns/:id/start', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid campaign ID' });
      return;
    }
    const existing = db.getCampaign(id);
    if (!existing) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    if (
      existing.aiMode === 'variant_pool' &&
      existing.variants.filter((v) => v.approved).length === 0
    ) {
      res.status(400).json({
        error: 'Approve at least 1 variant before starting this Variant Pool campaign.',
      });
      return;
    }
    const updated = db.setCampaignStatus(id, 'running');
    if (!updated) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    void worker.tick();
    res.json(updated);
  });

  app.post('/api/campaigns/:id/pause', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid campaign ID' });
      return;
    }
    const updated = db.setCampaignStatus(id, 'paused');
    if (!updated) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    res.json(updated);
  });

  app.post('/api/campaigns/:id/resume', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid campaign ID' });
      return;
    }
    const existing = db.getCampaign(id);
    if (!existing) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    if (
      existing.aiMode === 'variant_pool' &&
      existing.variants.filter((v) => v.approved).length === 0
    ) {
      res.status(400).json({
        error: 'Approve at least 1 variant before resuming this Variant Pool campaign.',
      });
      return;
    }
    const updated = db.setCampaignStatus(id, 'running');
    if (!updated) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    void worker.tick();
    res.json(updated);
  });

  app.post('/api/campaigns/:id/stop', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid campaign ID' });
      return;
    }
    const updated = db.setCampaignStatus(id, 'stopped');
    if (!updated) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    res.json(updated);
  });

  app.post('/api/campaigns/:id/retry-failed', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid campaign ID' });
      return;
    }
    const updated = db.retryFailedJobs(id);
    if (!updated) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    void worker.tick();
    res.json(updated);
  });

  app.get('/api/campaigns/:id/export-clean', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid campaign ID' });
      return;
    }
    const rawMode = String(req.query.mode ?? 'clean');
    const mode: 'clean' | 'sent_only' = rawMode === 'sent_only' ? 'sent_only' : 'clean';
    const exported = db.exportCleanedCampaignRows(id, mode);
    if (!exported) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    const excludedCount = Math.max(0, exported.counts.total - exported.counts.exported);
    sendCsvDownload(
      res,
      exported.campaign.name,
      'cleaned-list',
      exported.columns,
      exported.rows,
      excludedCount
    );
  });

  app.post('/api/campaigns/send-test', async (req, res) => {
    try {
      const {
        senderId,
        testEmail,
        subjectTemplate,
        bodyHtmlTemplate,
        bodyTextTemplate,
        aiMode,
        protectedTokens,
        variants,
        sampleVariables,
        includeUnsubscribe,
        attachments,
      } = req.body ?? {};

      if (!senderId || !testEmail) {
        res.status(400).json({ error: 'Select a sender and enter a test recipient email.' });
        return;
      }

      const sender = db.getInternalSender(Number(senderId));
      if (!sender) {
        res.status(404).json({ error: 'Selected sender not found.' });
        return;
      }

      const aiConfig = db.getInternalAIConfig();
      const prepared = await prepareEmailContent({
        subjectTemplate: String(subjectTemplate ?? 'Test Email'),
        bodyHtmlTemplate: String(bodyHtmlTemplate ?? ''),
        bodyTextTemplate: String(bodyTextTemplate ?? ''),
        variables: (sampleVariables ?? { name: 'Test User' }) as Record<string, string>,
        recipientEmail: String(testEmail),
        protectedTokens: Array.isArray(protectedTokens) ? protectedTokens.map(String) : [],
        variants: Array.isArray(variants) ? (variants as CampaignVariant[]) : [],
        aiMode: (aiMode ?? 'none') as AIMode,
        aiConfig,
        includeUnsubscribe: Boolean(includeUnsubscribe),
      });

      const resolvedAttachments = resolveAttachmentFiles(
        Array.isArray(attachments) ? (attachments as AttachmentRef[]) : [],
        uploadsDir
      );

      const sent = await transport.send(sender, {
        to: String(testEmail),
        subject: `[TEST] ${prepared.subject}`,
        text: prepared.bodyText,
        html: prepared.bodyHtml,
        attachments: resolvedAttachments,
      });

      res.json({
        ok: true,
        message: `Test email sent from ${sender.email} to ${testEmail} (${sent.messageId}).`,
        preview: prepared,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to send test email',
      });
    }
  });

  app.delete('/api/campaigns/:id', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid campaign ID' });
      return;
    }
    const existing = db.getCampaign(id);
    const deleted = db.deleteCampaign(id);
    if (!deleted) {
      res.status(404).json({ error: 'Campaign not found' });
      return;
    }
    if (existing && existing.attachments.length > 0) {
      removeUnreferencedAttachments(
        existing.attachments,
        db.getReferencedAttachmentStoredNames(),
        uploadsDir
      );
    }
    res.json({ ok: true });
  });

  // -------------------- Suppressions & Unsubscribe --------------------

  app.get('/api/suppressions', (_req, res) => {
    res.json(db.listSuppressions());
  });

  app.post('/api/suppressions', (req, res) => {
    const email = String(req.body?.email ?? '').trim();
    const reason = String(req.body?.reason ?? 'manual').trim();
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Valid email address is required.' });
      return;
    }
    const created = db.addSuppression(email, reason);
    res.status(201).json(created);
  });

  app.delete('/api/suppressions/:id', (req, res) => {
    const id = parseIdParam(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid suppression ID' });
      return;
    }
    const deleted = db.removeSuppression(id);
    if (!deleted) {
      res.status(404).json({ error: 'Entry not found' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/suppressions/bulk-add', (req, res) => {
    const emails = Array.isArray(req.body?.emails)
      ? req.body.emails.map((v: unknown) => String(v ?? ''))
      : [];
    const reason = String(req.body?.reason ?? 'manual').trim() || 'manual';
    const addedCount = db.addSuppressionsBulk(emails, reason);
    res.status(201).json({ ok: true, addedCount });
  });

  app.post('/api/suppressions/bulk-delete', (req, res) => {
    const ids = Array.isArray(req.body?.ids)
      ? req.body.ids.map((v: unknown) => Number(v))
      : [];
    const deletedCount = db.removeSuppressionsBulk(ids);
    res.json({ ok: true, deletedCount });
  });

  app.get('/api/unsubscribe', (req, res) => {
    const email = String(req.query.email ?? '').trim();
    if (email && email.includes('@')) {
      db.addSuppression(email, 'unsubscribed');
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html>
  <head><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Unsubscribed</title></head>
  <body style="font-family:system-ui,sans-serif;max-width:480px;margin:60px auto;padding:20px;text-align:center;color:#0f172a;">
    <h2>You have been unsubscribed</h2>
    <p style="color:#475569;">${email ? `${email.replace(/[<>&"]/g, '')} has been removed from future mailings.` : 'You have been removed from future mailings.'}</p>
  </body>
</html>`);
  });

  app.post('/api/unsubscribe', (req, res) => {
    const email = String(req.body?.email ?? req.query.email ?? '').trim();
    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Valid email required' });
      return;
    }
    db.addSuppression(email, 'unsubscribed');
    res.json({ ok: true, email });
  });

  // Error handler for Multer / unexpected JSON issues
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(400).json({ error: err.message || 'Request error' });
  });

  // Serve built React SPA if present
  if (deps.clientDistDir && fs.existsSync(deps.clientDistDir)) {
    app.use(express.static(deps.clientDistDir));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(deps.clientDistDir!, 'index.html'));
    });
  }

  return app;
}
