import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  AIConfigDTO,
  AIConfigUpdateInput,
  AIMode,
  AttachmentRef,
  BodySourceType,
  CampaignCreateInput,
  CampaignDTO,
  CampaignJobDTO,
  CampaignJobStatus,
  CampaignStatus,
  CampaignUpdateInput,
  CampaignVariant,
  RecipientListSummary,
  RecipientRow,
  SenderDTO,
  SenderPresetId,
  SenderStatus,
  SenderUpsertInput,
  SuppressionDTO,
  TemplateDTO,
} from '../shared/types';
import {
  cleanDisplayName,
  detectEmailQualityIssue,
  isValidEmail,
  sanitizeOcrEmail,
} from './parsers/listParser';
import { DEFAULT_AI_SYSTEM_PROMPT } from './presets';

export interface InternalSenderRecord extends SenderDTO {
  smtpPass: string;
}

export interface InternalAIConfig extends AIConfigDTO {
  apiKey: string;
}

export interface InternalCampaignJob extends CampaignJobDTO {
  variables: Record<string, string>;
}

export function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeEffectiveDailyLimit(params: {
  dailyLimit: number;
  warmupEnabled: boolean;
  warmupStartDate: string | null;
  warmupBaseLimit: number;
  warmupDailyIncrement: number;
  today?: string;
}): number {
  const cap = Math.max(1, params.dailyLimit);
  if (!params.warmupEnabled || !params.warmupStartDate) return cap;
  const todayStr = params.today || getTodayDateString();
  const startMs = Date.parse(`${params.warmupStartDate}T00:00:00Z`);
  const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(todayMs)) return cap;
  const daysElapsed = Math.max(0, Math.floor((todayMs - startMs) / 86_400_000));
  const ramped =
    Math.max(1, params.warmupBaseLimit) +
    daysElapsed * Math.max(1, params.warmupDailyIncrement);
  return Math.min(cap, ramped);
}

export class AppDatabase {
  public readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS senders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        reply_to TEXT NOT NULL DEFAULT '',
        provider_preset TEXT NOT NULL DEFAULT 'custom',
        smtp_host TEXT NOT NULL,
        smtp_port INTEGER NOT NULL DEFAULT 587,
        smtp_secure INTEGER NOT NULL DEFAULT 0,
        smtp_user TEXT NOT NULL,
        smtp_pass TEXT NOT NULL,
        daily_limit INTEGER NOT NULL DEFAULT 50,
        warmup_enabled INTEGER NOT NULL DEFAULT 0,
        warmup_start_date TEXT,
        warmup_base_limit INTEGER NOT NULL DEFAULT 10,
        warmup_daily_increment INTEGER NOT NULL DEFAULT 5,
        imap_host TEXT NOT NULL DEFAULT '',
        imap_port INTEGER NOT NULL DEFAULT 993,
        imap_secure INTEGER NOT NULL DEFAULT 1,
        last_imap_sync_at TEXT,
        sent_today INTEGER NOT NULL DEFAULT 0,
        sent_today_date TEXT NOT NULL,
        min_delay_sec INTEGER NOT NULL DEFAULT 15,
        max_delay_sec INTEGER NOT NULL DEFAULT 45,
        enabled INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'idle',
        last_error TEXT,
        last_sent_at TEXT,
        cooldown_until TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS recipient_lists (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        source_filename TEXT NOT NULL,
        total_count INTEGER NOT NULL DEFAULT 0,
        valid_count INTEGER NOT NULL DEFAULT 0,
        columns_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS recipients (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        list_id INTEGER NOT NULL REFERENCES recipient_lists(id) ON DELETE CASCADE,
        email TEXT NOT NULL,
        name TEXT NOT NULL DEFAULT '',
        variables_json TEXT NOT NULL DEFAULT '{}',
        is_valid INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_recipients_list_id ON recipients(list_id);

      CREATE TABLE IF NOT EXISTS suppressions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        reason TEXT NOT NULL DEFAULT 'manual',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        subject TEXT NOT NULL,
        body_html TEXT NOT NULL,
        body_text TEXT NOT NULL,
        source_type TEXT NOT NULL DEFAULT 'editor',
        source_filename TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        mode TEXT NOT NULL DEFAULT 'none',
        provider_name TEXT NOT NULL DEFAULT 'Off (Base Template)',
        endpoint_url TEXT NOT NULL DEFAULT 'http://localhost:11434',
        model TEXT NOT NULL DEFAULT 'llama3.2:3b',
        api_key TEXT NOT NULL DEFAULT '',
        system_prompt TEXT NOT NULL,
        temperature REAL NOT NULL DEFAULT 0.7,
        fallback_to_template INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS campaigns (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        list_id INTEGER NOT NULL REFERENCES recipient_lists(id),
        subject_template TEXT NOT NULL,
        body_html_template TEXT NOT NULL,
        body_text_template TEXT NOT NULL,
        body_source_type TEXT NOT NULL DEFAULT 'editor',
        ai_mode TEXT NOT NULL DEFAULT 'none',
        protected_tokens_json TEXT NOT NULL DEFAULT '[]',
        variants_json TEXT NOT NULL DEFAULT '[]',
        sender_ids_json TEXT NOT NULL DEFAULT '[]',
        attachments_json TEXT NOT NULL DEFAULT '[]',
        include_unsubscribe INTEGER NOT NULL DEFAULT 1,
        dedupe_days INTEGER NOT NULL DEFAULT 0,
        scheduled_at TEXT,
        send_window_start TEXT,
        send_window_end TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        total_jobs INTEGER NOT NULL DEFAULT 0,
        sent_count INTEGER NOT NULL DEFAULT 0,
        failed_count INTEGER NOT NULL DEFAULT 0,
        skipped_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS campaign_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
        recipient_id INTEGER,
        recipient_email TEXT NOT NULL,
        variables_json TEXT NOT NULL DEFAULT '{}',
        sender_id INTEGER,
        sender_email TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        final_subject TEXT,
        final_body_preview TEXT,
        ai_used TEXT,
        error_message TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        sent_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_campaign_jobs_campaign_status ON campaign_jobs(campaign_id, status);
    `);

    const aiRow = this.db.prepare('SELECT id FROM ai_config WHERE id = 1').get();
    if (!aiRow) {
      this.db
        .prepare(
          `INSERT INTO ai_config (id, mode, provider_name, endpoint_url, model, api_key, system_prompt, temperature, fallback_to_template)
           VALUES (1, 'none', 'Off (Base Template)', 'http://localhost:11434', 'llama3.2:3b', '', ?, 0.7, 1)`
        )
        .run(DEFAULT_AI_SYSTEM_PROMPT);
    }

    const pausedSetting = this.db
      .prepare("SELECT value FROM app_settings WHERE key = 'global_paused'")
      .get();
    if (!pausedSetting) {
      this.db
        .prepare("INSERT INTO app_settings (key, value) VALUES ('global_paused', '0')")
        .run();
    }

    // Safe schema migration for existing SQLite databases
    this.ensureColumns('recipients', [
      ['invalid_reason', "TEXT NOT NULL DEFAULT ''"],
    ]);
    this.ensureColumns('senders', [
      ['warmup_enabled', 'INTEGER NOT NULL DEFAULT 0'],
      ['warmup_start_date', 'TEXT'],
      ['warmup_base_limit', 'INTEGER NOT NULL DEFAULT 10'],
      ['warmup_daily_increment', 'INTEGER NOT NULL DEFAULT 5'],
      ['imap_host', "TEXT NOT NULL DEFAULT ''"],
      ['imap_port', 'INTEGER NOT NULL DEFAULT 993'],
      ['imap_secure', 'INTEGER NOT NULL DEFAULT 1'],
      ['last_imap_sync_at', 'TEXT'],
    ]);
    this.ensureColumns('campaigns', [
      ['attachments_json', "TEXT NOT NULL DEFAULT '[]'"],
      ['variants_json', "TEXT NOT NULL DEFAULT '[]'"],
      ['dedupe_days', 'INTEGER NOT NULL DEFAULT 0'],
      ['scheduled_at', 'TEXT'],
      ['send_window_start', 'TEXT'],
      ['send_window_end', 'TEXT'],
    ]);

    // Recover any interrupted jobs or senders after an unexpected restart
    this.db
      .prepare("UPDATE campaign_jobs SET status = 'pending' WHERE status = 'processing'")
      .run();
    this.db
      .prepare("UPDATE senders SET status = 'idle' WHERE status = 'sending'")
      .run();
  }

  private ensureColumns(table: string, cols: Array<[string, string]>): void {
    const existing = this.db
      .prepare(`PRAGMA table_info(${table})`)
      .all() as Array<{ name: string }>;
    const existingSet = new Set(existing.map((c) => c.name));
    for (const [name, ddl] of cols) {
      if (!existingSet.has(name)) {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`);
      }
    }
  }

  public close(): void {
    this.db.close();
  }

  // -------------------- Global Settings & Passcode --------------------

  public getSetting(key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  public setSetting(key: string, value: string): void {
    this.db
      .prepare(
        'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      )
      .run(key, value);
  }

  public getOrCreateSessionSecret(): string {
    const existing = this.getSetting('session_secret');
    if (existing) return existing;
    const generated = crypto.randomBytes(32).toString('hex');
    this.setSetting('session_secret', generated);
    return generated;
  }

  public isPasscodeEnabled(): boolean {
    return Boolean(this.getSetting('passcode_hash'));
  }

  public setPasscode(passcode: string | null): void {
    const clean = (passcode ?? '').trim();
    if (!clean) {
      this.db.prepare("DELETE FROM app_settings WHERE key = 'passcode_hash'").run();
      return;
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(clean, salt, 64).toString('hex');
    this.setSetting('passcode_hash', `${salt}:${derived}`);
  }

  public verifyPasscode(candidate: string): boolean {
    const stored = this.getSetting('passcode_hash');
    if (!stored) return true;
    const [salt, hashHex] = stored.split(':');
    if (!salt || !hashHex) return false;
    const candidateBuf = crypto.scryptSync(candidate.trim(), salt, 64);
    const storedBuf = Buffer.from(hashHex, 'hex');
    if (candidateBuf.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(candidateBuf, storedBuf);
  }

  public isGlobalPaused(): boolean {
    const row = this.db
      .prepare("SELECT value FROM app_settings WHERE key = 'global_paused'")
      .get() as { value: string } | undefined;
    return row?.value === '1';
  }

  public setGlobalPaused(paused: boolean): void {
    this.db
      .prepare(
        "INSERT INTO app_settings (key, value) VALUES ('global_paused', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(paused ? '1' : '0');
  }

  // -------------------- Senders --------------------

  private resetStaleDailyCounters(): void {
    const today = getTodayDateString();
    this.db
      .prepare(
        `UPDATE senders
         SET sent_today = 0,
             sent_today_date = ?,
             status = CASE WHEN status = 'limit_reached' THEN 'idle' ELSE status END
         WHERE sent_today_date != ?`
      )
      .run(today, today);
  }

  private mapSenderRow(row: Record<string, unknown>): InternalSenderRecord {
    const dailyLimit = Number(row.daily_limit);
    const warmupEnabled = Boolean(row.warmup_enabled);
    const warmupStartDate = row.warmup_start_date ? String(row.warmup_start_date) : null;
    const warmupBaseLimit = Number(row.warmup_base_limit ?? 10);
    const warmupDailyIncrement = Number(row.warmup_daily_increment ?? 5);
    const effectiveDailyLimit = computeEffectiveDailyLimit({
      dailyLimit,
      warmupEnabled,
      warmupStartDate,
      warmupBaseLimit,
      warmupDailyIncrement,
    });

    return {
      id: Number(row.id),
      name: String(row.name),
      email: String(row.email),
      replyTo: String(row.reply_to ?? ''),
      providerPreset: row.provider_preset as SenderPresetId,
      smtpHost: String(row.smtp_host),
      smtpPort: Number(row.smtp_port),
      smtpSecure: Boolean(row.smtp_secure),
      smtpUser: String(row.smtp_user),
      smtpPass: String(row.smtp_pass ?? ''),
      hasPassword: Boolean(row.smtp_pass),
      dailyLimit,
      effectiveDailyLimit,
      warmupEnabled,
      warmupStartDate,
      warmupBaseLimit,
      warmupDailyIncrement,
      imapHost: String(row.imap_host ?? ''),
      imapPort: Number(row.imap_port ?? 993),
      imapSecure: row.imap_secure === undefined ? true : Boolean(row.imap_secure),
      lastImapSyncAt: row.last_imap_sync_at ? String(row.last_imap_sync_at) : null,
      sentToday: Number(row.sent_today),
      sentTodayDate: String(row.sent_today_date),
      minDelaySec: Number(row.min_delay_sec),
      maxDelaySec: Number(row.max_delay_sec),
      enabled: Boolean(row.enabled),
      status: row.status as SenderStatus,
      lastError: row.last_error ? String(row.last_error) : null,
      lastSentAt: row.last_sent_at ? String(row.last_sent_at) : null,
      cooldownUntil: row.cooldown_until ? String(row.cooldown_until) : null,
      createdAt: String(row.created_at),
    };
  }

  public toPublicSender(record: InternalSenderRecord): SenderDTO {
    const { smtpPass: _omit, ...safe } = record;
    return safe;
  }

  public listSenders(): SenderDTO[] {
    this.resetStaleDailyCounters();
    const rows = this.db
      .prepare('SELECT * FROM senders ORDER BY id ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => this.toPublicSender(this.mapSenderRow(row)));
  }

  public getInternalSender(id: number): InternalSenderRecord | null {
    this.resetStaleDailyCounters();
    const row = this.db
      .prepare('SELECT * FROM senders WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapSenderRow(row) : null;
  }

  public listInternalSenders(): InternalSenderRecord[] {
    this.resetStaleDailyCounters();
    const rows = this.db
      .prepare('SELECT * FROM senders ORDER BY id ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapSenderRow(row));
  }

  public createSender(input: SenderUpsertInput): SenderDTO {
    const now = new Date().toISOString();
    const today = getTodayDateString();
    const minDelay = Math.max(1, Math.min(3600, Math.round(input.minDelaySec || 15)));
    const maxDelay = Math.max(minDelay, Math.min(3600, Math.round(input.maxDelaySec || 45)));
    const warmupEnabled = Boolean(input.warmupEnabled);
    const res = this.db
      .prepare(
        `INSERT INTO senders (
          name, email, reply_to, provider_preset, smtp_host, smtp_port, smtp_secure,
          smtp_user, smtp_pass, daily_limit, warmup_enabled, warmup_start_date,
          warmup_base_limit, warmup_daily_increment, imap_host, imap_port, imap_secure,
          sent_today, sent_today_date, min_delay_sec, max_delay_sec, enabled, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'idle', ?)`
      )
      .run(
        input.name.trim(),
        input.email.trim(),
        (input.replyTo ?? '').trim(),
        input.providerPreset,
        input.smtpHost.trim(),
        Number(input.smtpPort) || 587,
        input.smtpSecure ? 1 : 0,
        input.smtpUser.trim(),
        input.smtpPass ?? '',
        Math.max(1, Math.round(input.dailyLimit || 50)),
        warmupEnabled ? 1 : 0,
        warmupEnabled ? today : null,
        Math.max(1, Math.round(input.warmupBaseLimit || 10)),
        Math.max(1, Math.round(input.warmupDailyIncrement || 5)),
        (input.imapHost ?? '').trim(),
        Number(input.imapPort) || 993,
        input.imapSecure === false ? 0 : 1,
        today,
        minDelay,
        maxDelay,
        input.enabled === false ? 0 : 1,
        now
      );
    const created = this.getInternalSender(Number(res.lastInsertRowid));
    if (!created) throw new Error('Failed to create sender');
    return this.toPublicSender(created);
  }

  public updateSender(id: number, input: Partial<SenderUpsertInput>): SenderDTO | null {
    const existing = this.getInternalSender(id);
    if (!existing) return null;

    const minDelay = Math.max(
      1,
      Math.min(3600, Math.round(input.minDelaySec ?? existing.minDelaySec))
    );
    const maxDelay = Math.max(
      minDelay,
      Math.min(3600, Math.round(input.maxDelaySec ?? existing.maxDelaySec))
    );
    const enabled = input.enabled !== undefined ? input.enabled : existing.enabled;
    const nextPass =
      input.smtpPass !== undefined && input.smtpPass !== ''
        ? input.smtpPass
        : existing.smtpPass;
    const nextStatus: SenderStatus = !enabled
      ? 'paused'
      : existing.status === 'paused'
        ? 'idle'
        : existing.status;

    const warmupEnabled =
      input.warmupEnabled !== undefined ? input.warmupEnabled : existing.warmupEnabled;
    const warmupStartDate = warmupEnabled
      ? existing.warmupStartDate ?? getTodayDateString()
      : null;

    this.db
      .prepare(
        `UPDATE senders SET
          name = ?, email = ?, reply_to = ?, provider_preset = ?,
          smtp_host = ?, smtp_port = ?, smtp_secure = ?, smtp_user = ?, smtp_pass = ?,
          daily_limit = ?, warmup_enabled = ?, warmup_start_date = ?,
          warmup_base_limit = ?, warmup_daily_increment = ?,
          imap_host = ?, imap_port = ?, imap_secure = ?,
          min_delay_sec = ?, max_delay_sec = ?,
          enabled = ?, status = ?
        WHERE id = ?`
      )
      .run(
        (input.name ?? existing.name).trim(),
        (input.email ?? existing.email).trim(),
        (input.replyTo ?? existing.replyTo).trim(),
        input.providerPreset ?? existing.providerPreset,
        (input.smtpHost ?? existing.smtpHost).trim(),
        Number(input.smtpPort ?? existing.smtpPort),
        (input.smtpSecure ?? existing.smtpSecure) ? 1 : 0,
        (input.smtpUser ?? existing.smtpUser).trim(),
        nextPass,
        Math.max(1, Math.round(input.dailyLimit ?? existing.dailyLimit)),
        warmupEnabled ? 1 : 0,
        warmupStartDate,
        Math.max(1, Math.round(input.warmupBaseLimit ?? existing.warmupBaseLimit)),
        Math.max(1, Math.round(input.warmupDailyIncrement ?? existing.warmupDailyIncrement)),
        (input.imapHost ?? existing.imapHost).trim(),
        Number(input.imapPort ?? existing.imapPort),
        (input.imapSecure ?? existing.imapSecure) ? 1 : 0,
        minDelay,
        maxDelay,
        enabled ? 1 : 0,
        nextStatus,
        id
      );

    const updated = this.getInternalSender(id);
    return updated ? this.toPublicSender(updated) : null;
  }

  public recordImapSync(id: number): void {
    this.db
      .prepare('UPDATE senders SET last_imap_sync_at = ? WHERE id = ?')
      .run(new Date().toISOString(), id);
  }

  public setSenderEnabled(id: number, enabled: boolean): SenderDTO | null {
    const existing = this.getInternalSender(id);
    if (!existing) return null;
    const nextStatus: SenderStatus = enabled
      ? existing.sentToday >= existing.effectiveDailyLimit
        ? 'limit_reached'
        : 'idle'
      : 'paused';
    this.db
      .prepare('UPDATE senders SET enabled = ?, status = ?, last_error = NULL WHERE id = ?')
      .run(enabled ? 1 : 0, nextStatus, id);
    const updated = this.getInternalSender(id);
    return updated ? this.toPublicSender(updated) : null;
  }

  public resetSenderCounter(id: number): SenderDTO | null {
    const existing = this.getInternalSender(id);
    if (!existing) return null;
    const today = getTodayDateString();
    const nextStatus: SenderStatus = existing.enabled ? 'idle' : 'paused';
    this.db
      .prepare(
        'UPDATE senders SET sent_today = 0, sent_today_date = ?, status = ?, last_error = NULL, cooldown_until = NULL WHERE id = ?'
      )
      .run(today, nextStatus, id);
    const updated = this.getInternalSender(id);
    return updated ? this.toPublicSender(updated) : null;
  }

  public markSenderSending(id: number): void {
    this.db
      .prepare("UPDATE senders SET status = 'sending', last_error = NULL WHERE id = ?")
      .run(id);
  }

  public recordSenderSuccess(id: number, delaySec: number): void {
    const sender = this.getInternalSender(id);
    if (!sender) return;
    const now = new Date();
    const cooldown = new Date(now.getTime() + delaySec * 1000).toISOString();
    const nextSent = sender.sentToday + 1;
    const nextStatus: SenderStatus =
      !sender.enabled
        ? 'paused'
        : nextSent >= sender.effectiveDailyLimit
          ? 'limit_reached'
          : 'idle';

    this.db
      .prepare(
        `UPDATE senders
         SET sent_today = ?, sent_today_date = ?, status = ?, last_error = NULL,
             last_sent_at = ?, cooldown_until = ?
         WHERE id = ?`
      )
      .run(nextSent, getTodayDateString(), nextStatus, now.toISOString(), cooldown, id);
  }

  public recordSenderError(id: number, errorMessage: string, cooldownSec = 60): void {
    const cooldown = new Date(Date.now() + cooldownSec * 1000).toISOString();
    this.db
      .prepare(
        `UPDATE senders SET status = 'error', last_error = ?, cooldown_until = ? WHERE id = ?`
      )
      .run(errorMessage.slice(0, 500), cooldown, id);
  }

  public deleteSender(id: number): boolean {
    const res = this.db.prepare('DELETE FROM senders WHERE id = ?').run(id);
    return res.changes > 0;
  }

  // -------------------- Lists & Recipients --------------------

  public listRecipientLists(): RecipientListSummary[] {
    const rows = this.db
      .prepare('SELECT * FROM recipient_lists ORDER BY id DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      sourceFilename: String(r.source_filename),
      totalCount: Number(r.total_count),
      validCount: Number(r.valid_count),
      columns: JSON.parse(String(r.columns_json || '[]')),
      createdAt: String(r.created_at),
    }));
  }

  public getRecipientList(id: number): RecipientListSummary | null {
    const r = this.db
      .prepare('SELECT * FROM recipient_lists WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: Number(r.id),
      name: String(r.name),
      sourceFilename: String(r.source_filename),
      totalCount: Number(r.total_count),
      validCount: Number(r.valid_count),
      columns: JSON.parse(String(r.columns_json || '[]')),
      createdAt: String(r.created_at),
    };
  }

  public createRecipientList(
    name: string,
    sourceFilename: string,
    columns: string[],
    rows: RecipientRow[]
  ): RecipientListSummary {
    const now = new Date().toISOString();
    const validCount = rows.filter((r) => r.isValid).length;

    this.db.exec('BEGIN');
    try {
      const res = this.db
        .prepare(
          `INSERT INTO recipient_lists (name, source_filename, total_count, valid_count, columns_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(name.trim(), sourceFilename, rows.length, validCount, JSON.stringify(columns), now);

      const listId = Number(res.lastInsertRowid);
      const insertRecipient = this.db.prepare(
        `INSERT INTO recipients (list_id, email, name, variables_json, is_valid, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      );

      for (const row of rows) {
        insertRecipient.run(
          listId,
          row.email.trim().toLowerCase(),
          cleanDisplayName(row.name),
          JSON.stringify(row.variables ?? {}),
          row.isValid ? 1 : 0,
          now
        );
      }

      this.db.exec('COMMIT');
      const created = this.getRecipientList(listId);
      if (!created) throw new Error('Failed to retrieve created recipient list');
      return created;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public getRecipientsByList(listId: number, limit = 10000): RecipientRow[] {
    const suppressedSet = new Set(
      this.listSuppressions().map((s) => s.email.toLowerCase())
    );
    const rows = this.db
      .prepare('SELECT * FROM recipients WHERE list_id = ? ORDER BY id ASC LIMIT ?')
      .all(listId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => {
      const email = String(r.email);
      const valid = Boolean(r.is_valid);
      const invalidReason = String(r.invalid_reason ?? '').trim();
      const issue = valid ? detectEmailQualityIssue(email) : null;
      return {
        id: Number(r.id),
        email,
        name: String(r.name ?? ''),
        variables: JSON.parse(String(r.variables_json || '{}')),
        isValid: valid,
        isSuppressed: suppressedSet.has(email.toLowerCase()),
        ...(issue
          ? {
              qualityWarning: issue.qualityWarning,
              suggestedEmail: issue.suggestedEmail,
            }
          : !valid && invalidReason
            ? { qualityWarning: invalidReason }
            : {}),
      };
    });
  }

  private recomputeRecipientListCounts(listId: number): RecipientListSummary | null {
    const agg = this.db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN is_valid = 1 THEN 1 ELSE 0 END) AS valid
         FROM recipients WHERE list_id = ?`
      )
      .get(listId) as { total: number; valid: number | null };

    this.db
      .prepare('UPDATE recipient_lists SET total_count = ?, valid_count = ? WHERE id = ?')
      .run(Number(agg.total ?? 0), Number(agg.valid ?? 0), listId);

    return this.getRecipientList(listId);
  }

  private applyRecipientPatchTx(
    listId: number,
    recipientId: number,
    patch: { email?: string; name?: string },
    affectedCampaigns: Array<{ id: number }>,
    suppressedSet: Set<string>
  ): RecipientRow | null {
    const row = this.db
      .prepare('SELECT * FROM recipients WHERE id = ? AND list_id = ?')
      .get(recipientId, listId) as Record<string, unknown> | undefined;
    if (!row) return null;

    const currentEmail = String(row.email);
    const nextEmail =
      patch.email !== undefined
        ? sanitizeOcrEmail(patch.email).toLowerCase()
        : currentEmail;

    if (!nextEmail) {
      throw new Error('Email address cannot be empty.');
    }

    if (nextEmail !== currentEmail) {
      const dup = this.db
        .prepare('SELECT id FROM recipients WHERE list_id = ? AND email = ? AND id != ?')
        .get(listId, nextEmail, recipientId);
      if (dup) {
        throw new Error(`"${nextEmail}" is already in this list.`);
      }
    }

    const nextName =
      patch.name !== undefined ? cleanDisplayName(patch.name) : String(row.name ?? '');
    const valid = isValidEmail(nextEmail);
    const vars = JSON.parse(String(row.variables_json || '{}')) as Record<string, string>;
    vars.email = nextEmail;
    if (patch.name !== undefined) {
      if (nextName) {
        vars.name = nextName;
      } else {
        delete vars.name;
      }
    } else if (nextName) {
      vars.name = nextName;
    }

    this.db
      .prepare(
        "UPDATE recipients SET email = ?, name = ?, variables_json = ?, is_valid = ?, invalid_reason = '' WHERE id = ? AND list_id = ?"
      )
      .run(nextEmail, nextName, JSON.stringify(vars), valid ? 1 : 0, recipientId, listId);

    const suppressed = suppressedSet.has(nextEmail);
    if (affectedCampaigns.length > 0) {
      const jobStatus = !valid || suppressed ? 'skipped' : 'pending';
      const errMsg = !valid
        ? 'Invalid email format'
        : suppressed
          ? 'In suppression / unsubscribe list'
          : null;

      for (const c of affectedCampaigns) {
        this.db
          .prepare(
            `UPDATE campaign_jobs
             SET recipient_email = ?, variables_json = ?, status = ?, error_message = ?
             WHERE campaign_id = ? AND recipient_id = ? AND status IN ('pending', 'skipped')`
          )
          .run(nextEmail, JSON.stringify(vars), jobStatus, errMsg, c.id, recipientId);
      }
    }

    const issue = valid ? detectEmailQualityIssue(nextEmail) : null;
    return {
      id: recipientId,
      email: nextEmail,
      name: nextName,
      variables: vars,
      isValid: valid,
      isSuppressed: suppressed,
      ...(issue
        ? {
            qualityWarning: issue.qualityWarning,
            suggestedEmail: issue.suggestedEmail,
          }
        : {}),
    };
  }

  public updateRecipient(
    listId: number,
    recipientId: number,
    patch: { email?: string; name?: string }
  ): { list: RecipientListSummary; recipient: RecipientRow } | null {
    const rowExists = this.db
      .prepare('SELECT id FROM recipients WHERE id = ? AND list_id = ?')
      .get(recipientId, listId);
    if (!rowExists) return null;

    const affectedCampaigns = this.db
      .prepare("SELECT id FROM campaigns WHERE list_id = ? AND status IN ('draft', 'scheduled')")
      .all(listId) as Array<{ id: number }>;
    const suppressedSet = new Set(this.listSuppressions().map((s) => s.email.toLowerCase()));

    this.db.exec('BEGIN');
    try {
      const recipient = this.applyRecipientPatchTx(
        listId,
        recipientId,
        patch,
        affectedCampaigns,
        suppressedSet
      );
      if (!recipient) {
        this.db.exec('ROLLBACK');
        return null;
      }

      for (const c of affectedCampaigns) {
        this.recomputeCampaignProgress(c.id);
      }
      const list = this.recomputeRecipientListCounts(listId)!;
      this.db.exec('COMMIT');
      return { list, recipient };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public updateRecipientsBulk(
    listId: number,
    updates: Array<{ id: number; email?: string; name?: string }>
  ): {
    list: RecipientListSummary;
    updated: RecipientRow[];
    skippedDuplicates: string[];
  } | null {
    const existingList = this.getRecipientList(listId);
    if (!existingList) return null;

    const affectedCampaigns = this.db
      .prepare("SELECT id FROM campaigns WHERE list_id = ? AND status IN ('draft', 'scheduled')")
      .all(listId) as Array<{ id: number }>;
    const suppressedSet = new Set(this.listSuppressions().map((s) => s.email.toLowerCase()));

    const updated: RecipientRow[] = [];
    const skippedDuplicates: string[] = [];

    this.db.exec('BEGIN');
    try {
      for (const item of updates) {
        if (!Number.isInteger(item.id) || item.id <= 0) continue;
        try {
          const rec = this.applyRecipientPatchTx(
            listId,
            item.id,
            { email: item.email, name: item.name },
            affectedCampaigns,
            suppressedSet
          );
          if (rec) updated.push(rec);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (msg.includes('already in this list') && item.email) {
            skippedDuplicates.push(item.email);
          } else {
            throw err;
          }
        }
      }

      if (updated.length > 0) {
        for (const c of affectedCampaigns) {
          this.recomputeCampaignProgress(c.id);
        }
      }
      const list = this.recomputeRecipientListCounts(listId)!;
      this.db.exec('COMMIT');
      return { list, updated, skippedDuplicates };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public markDeadDomainsInvalid(
    listId: number,
    deadDomains: Map<string, string>
  ): {
    list: RecipientListSummary;
    deadRecipients: Array<{ id: number; email: string; domain: string; reason: string }>;
  } | null {
    const existingList = this.getRecipientList(listId);
    if (!existingList) return null;

    if (deadDomains.size === 0) {
      return { list: existingList, deadRecipients: [] };
    }

    const rows = this.db
      .prepare('SELECT id, email FROM recipients WHERE list_id = ? AND is_valid = 1')
      .all(listId) as Array<{ id: number; email: string }>;

    const matched: Array<{ id: number; email: string; domain: string; reason: string }> = [];
    for (const r of rows) {
      const email = String(r.email);
      const atIdx = email.lastIndexOf('@');
      const domain = (atIdx >= 0 ? email.slice(atIdx + 1) : '').trim().toLowerCase();
      const reason = deadDomains.get(domain);
      if (reason) {
        matched.push({ id: Number(r.id), email, domain, reason });
      }
    }

    if (matched.length === 0) {
      return { list: existingList, deadRecipients: [] };
    }

    const affectedCampaigns = this.db
      .prepare("SELECT id FROM campaigns WHERE list_id = ? AND status IN ('draft', 'scheduled')")
      .all(listId) as Array<{ id: number }>;

    this.db.exec('BEGIN');
    try {
      const updateRecStmt = this.db.prepare(
        'UPDATE recipients SET is_valid = 0, invalid_reason = ? WHERE id = ? AND list_id = ?'
      );
      const updateJobStmt = this.db.prepare(
        `UPDATE campaign_jobs
         SET status = 'skipped', error_message = ?
         WHERE campaign_id = ? AND recipient_id = ? AND status = 'pending'`
      );

      for (const item of matched) {
        updateRecStmt.run(item.reason, item.id, listId);
        for (const c of affectedCampaigns) {
          updateJobStmt.run(item.reason, c.id, item.id);
        }
      }

      for (const c of affectedCampaigns) {
        this.recomputeCampaignProgress(c.id);
      }
      const list = this.recomputeRecipientListCounts(listId)!;
      this.db.exec('COMMIT');
      return { list, deadRecipients: matched };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public deleteRecipientsBulk(
    listId: number,
    recipientIds: number[]
  ): { list: RecipientListSummary; deletedCount: number } | null {
    const existingList = this.getRecipientList(listId);
    if (!existingList) return null;

    const uniqueIds = Array.from(
      new Set(recipientIds.filter((id) => Number.isInteger(id) && id > 0))
    );
    if (uniqueIds.length === 0) {
      return { list: existingList, deletedCount: 0 };
    }

    const affectedCampaigns = this.db
      .prepare("SELECT id FROM campaigns WHERE list_id = ? AND status IN ('draft', 'scheduled')")
      .all(listId) as Array<{ id: number }>;

    let deletedCount = 0;
    const chunkSize = 500;

    this.db.exec('BEGIN');
    try {
      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');

        const res = this.db
          .prepare(`DELETE FROM recipients WHERE list_id = ? AND id IN (${placeholders})`)
          .run(listId, ...chunk);
        deletedCount += Number(res.changes ?? 0);

        for (const c of affectedCampaigns) {
          this.db
            .prepare(
              `DELETE FROM campaign_jobs
               WHERE campaign_id = ? AND status IN ('pending', 'skipped') AND recipient_id IN (${placeholders})`
            )
            .run(c.id, ...chunk);
        }
      }

      if (deletedCount > 0) {
        for (const c of affectedCampaigns) {
          this.recomputeCampaignProgress(c.id);
        }
      }
      const list = this.recomputeRecipientListCounts(listId)!;
      this.db.exec('COMMIT');
      return { list, deletedCount };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public deleteRecipient(
    listId: number,
    recipientId: number
  ): { list: RecipientListSummary } | null {
    const res = this.deleteRecipientsBulk(listId, [recipientId]);
    if (!res || res.deletedCount === 0) return null;
    return { list: res.list };
  }

  public deleteRecipientList(id: number): boolean {
    const res = this.db.prepare('DELETE FROM recipient_lists WHERE id = ?').run(id);
    return res.changes > 0;
  }

  // -------------------- Suppressions --------------------

  public listSuppressions(): SuppressionDTO[] {
    const rows = this.db
      .prepare('SELECT * FROM suppressions ORDER BY id DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      email: String(r.email),
      reason: String(r.reason),
      createdAt: String(r.created_at),
    }));
  }

  public isSuppressed(email: string): boolean {
    const row = this.db
      .prepare('SELECT id FROM suppressions WHERE email = ?')
      .get(email.trim().toLowerCase());
    return Boolean(row);
  }

  public addSuppression(email: string, reason = 'manual'): SuppressionDTO {
    const clean = email.trim().toLowerCase();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO suppressions (email, reason, created_at)
         VALUES (?, ?, ?)
         ON CONFLICT(email) DO UPDATE SET reason = excluded.reason`
      )
      .run(clean, reason, now);
    const row = this.db
      .prepare('SELECT * FROM suppressions WHERE email = ?')
      .get(clean) as Record<string, unknown>;
    return {
      id: Number(row.id),
      email: String(row.email),
      reason: String(row.reason),
      createdAt: String(row.created_at),
    };
  }

  public removeSuppression(id: number): boolean {
    const res = this.db.prepare('DELETE FROM suppressions WHERE id = ?').run(id);
    return res.changes > 0;
  }

  public addSuppressionsBulk(emails: string[], reason = 'manual'): number {
    const unique = Array.from(
      new Set(
        emails
          .map((e) => e.trim().toLowerCase())
          .filter((e) => e.includes('@'))
      )
    );
    if (unique.length === 0) return 0;

    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      `INSERT INTO suppressions (email, reason, created_at)
       VALUES (?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET reason = excluded.reason`
    );

    this.db.exec('BEGIN');
    try {
      for (const email of unique) {
        stmt.run(email, reason, now);
      }
      this.db.exec('COMMIT');
      return unique.length;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public removeSuppressionsBulk(ids: number[]): number {
    const unique = Array.from(new Set(ids.filter((id) => Number.isInteger(id) && id > 0)));
    if (unique.length === 0) return 0;

    let deletedCount = 0;
    const chunkSize = 500;
    this.db.exec('BEGIN');
    try {
      for (let i = 0; i < unique.length; i += chunkSize) {
        const chunk = unique.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const res = this.db
          .prepare(`DELETE FROM suppressions WHERE id IN (${placeholders})`)
          .run(...chunk);
        deletedCount += Number(res.changes ?? 0);
      }
      this.db.exec('COMMIT');
      return deletedCount;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  // -------------------- Templates --------------------

  public listTemplates(): TemplateDTO[] {
    const rows = this.db
      .prepare('SELECT * FROM templates ORDER BY updated_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      subject: String(r.subject),
      bodyHtml: String(r.body_html),
      bodyText: String(r.body_text),
      sourceType: r.source_type as BodySourceType,
      sourceFilename: r.source_filename ? String(r.source_filename) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  public createTemplate(input: {
    name: string;
    subject: string;
    bodyHtml: string;
    bodyText: string;
    sourceType: BodySourceType;
    sourceFilename?: string | null;
  }): TemplateDTO {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT INTO templates (name, subject, body_html, body_text, source_type, source_filename, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.name.trim(),
        input.subject,
        input.bodyHtml,
        input.bodyText,
        input.sourceType,
        input.sourceFilename ?? null,
        now,
        now
      );
    const row = this.db
      .prepare('SELECT * FROM templates WHERE id = ?')
      .get(Number(res.lastInsertRowid)) as Record<string, unknown>;
    return {
      id: Number(row.id),
      name: String(row.name),
      subject: String(row.subject),
      bodyHtml: String(row.body_html),
      bodyText: String(row.body_text),
      sourceType: row.source_type as BodySourceType,
      sourceFilename: row.source_filename ? String(row.source_filename) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public deleteTemplate(id: number): boolean {
    const res = this.db.prepare('DELETE FROM templates WHERE id = ?').run(id);
    return res.changes > 0;
  }

  // -------------------- AI Config --------------------

  public getInternalAIConfig(): InternalAIConfig {
    const row = this.db
      .prepare('SELECT * FROM ai_config WHERE id = 1')
      .get() as Record<string, unknown>;
    const apiKey = String(row.api_key ?? '');
    return {
      mode: row.mode as AIMode,
      providerName: String(row.provider_name),
      endpointUrl: String(row.endpoint_url),
      model: String(row.model),
      apiKey,
      hasApiKey: Boolean(apiKey),
      systemPrompt: String(row.system_prompt),
      temperature: Number(row.temperature),
      fallbackToTemplate: Boolean(row.fallback_to_template),
    };
  }

  public getPublicAIConfig(): AIConfigDTO {
    const { apiKey: _omit, ...safe } = this.getInternalAIConfig();
    return safe;
  }

  public updateAIConfig(input: AIConfigUpdateInput): AIConfigDTO {
    const existing = this.getInternalAIConfig();
    let nextApiKey = existing.apiKey;
    if (input.clearApiKey) {
      nextApiKey = '';
    } else if (input.apiKey !== undefined && input.apiKey !== '') {
      nextApiKey = input.apiKey.trim();
    }

    this.db
      .prepare(
        `UPDATE ai_config SET
          mode = ?, provider_name = ?, endpoint_url = ?, model = ?,
          api_key = ?, system_prompt = ?, temperature = ?, fallback_to_template = ?
         WHERE id = 1`
      )
      .run(
        input.mode ?? existing.mode,
        (input.providerName ?? existing.providerName).trim(),
        (input.endpointUrl ?? existing.endpointUrl).trim(),
        (input.model ?? existing.model).trim(),
        nextApiKey,
        input.systemPrompt ?? existing.systemPrompt,
        Math.max(0, Math.min(1.5, Number(input.temperature ?? existing.temperature))),
        (input.fallbackToTemplate ?? existing.fallbackToTemplate) ? 1 : 0
      );

    return this.getPublicAIConfig();
  }

  // -------------------- Campaigns & Jobs --------------------

  private mapCampaignRow(row: Record<string, unknown>): CampaignDTO {
    const total = Number(row.total_jobs);
    const sent = Number(row.sent_count);
    const failed = Number(row.failed_count);
    const skipped = Number(row.skipped_count);
    return {
      id: Number(row.id),
      name: String(row.name),
      listId: Number(row.list_id),
      listName: String(row.list_name ?? 'Deleted List'),
      subjectTemplate: String(row.subject_template),
      bodyHtmlTemplate: String(row.body_html_template),
      bodyTextTemplate: String(row.body_text_template),
      bodySourceType: row.body_source_type as BodySourceType,
      aiMode: row.ai_mode as AIMode,
      protectedTokens: JSON.parse(String(row.protected_tokens_json || '[]')),
      variants: JSON.parse(String(row.variants_json || '[]')) as CampaignVariant[],
      senderIds: JSON.parse(String(row.sender_ids_json || '[]')),
      attachments: JSON.parse(String(row.attachments_json || '[]')) as AttachmentRef[],
      includeUnsubscribe: Boolean(row.include_unsubscribe),
      dedupeDays: Number(row.dedupe_days ?? 0),
      scheduledAt: row.scheduled_at ? String(row.scheduled_at) : null,
      sendWindowStart: row.send_window_start ? String(row.send_window_start) : null,
      sendWindowEnd: row.send_window_end ? String(row.send_window_end) : null,
      status: row.status as CampaignStatus,
      totalJobs: total,
      sentCount: sent,
      failedCount: failed,
      skippedCount: skipped,
      pendingCount: Math.max(0, total - sent - failed - skipped),
      createdAt: String(row.created_at),
      startedAt: row.started_at ? String(row.started_at) : null,
      completedAt: row.completed_at ? String(row.completed_at) : null,
    };
  }

  public listCampaigns(): CampaignDTO[] {
    const rows = this.db
      .prepare(
        `SELECT c.*, rl.name AS list_name
         FROM campaigns c
         LEFT JOIN recipient_lists rl ON rl.id = c.list_id
         ORDER BY c.id DESC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCampaignRow(r));
  }

  public getCampaign(id: number): CampaignDTO | null {
    const row = this.db
      .prepare(
        `SELECT c.*, rl.name AS list_name
         FROM campaigns c
         LEFT JOIN recipient_lists rl ON rl.id = c.list_id
         WHERE c.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapCampaignRow(row) : null;
  }

  private populateJobsForCampaign(
    campaignId: number,
    listId: number,
    now: string
  ): number {
    const list = this.getRecipientList(listId);
    if (!list) {
      throw new Error('Recipient list not found');
    }

    const recipients = this.db
      .prepare('SELECT * FROM recipients WHERE list_id = ? ORDER BY id ASC')
      .all(listId) as Array<Record<string, unknown>>;

    if (recipients.length === 0) {
      throw new Error('Selected recipient list has no recipients');
    }

    const suppressedSet = new Set(
      this.listSuppressions().map((s) => s.email.toLowerCase())
    );

    const insertJob = this.db.prepare(
      `INSERT INTO campaign_jobs (
        campaign_id, recipient_id, recipient_email, variables_json, status, error_message, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    let skippedCount = 0;
    for (const r of recipients) {
      const email = String(r.email).trim().toLowerCase();
      const isValid = Boolean(r.is_valid);
      const isSupp = suppressedSet.has(email);
      const status: CampaignJobStatus = !isValid || isSupp ? 'skipped' : 'pending';
      const reason = !isValid
        ? 'Invalid email format'
        : isSupp
          ? 'In suppression / unsubscribe list'
          : null;
      if (status === 'skipped') skippedCount++;

      insertJob.run(
        campaignId,
        Number(r.id),
        email,
        String(r.variables_json || '{}'),
        status,
        reason,
        now
      );
    }

    this.db
      .prepare('UPDATE campaigns SET total_jobs = ?, skipped_count = ? WHERE id = ?')
      .run(recipients.length, skippedCount, campaignId);

    return recipients.length;
  }

  public createCampaign(input: CampaignCreateInput): CampaignDTO {
    const list = this.getRecipientList(input.listId);
    if (!list) {
      throw new Error('Recipient list not found');
    }

    const now = new Date().toISOString();
    const scheduledIso =
      input.scheduledAt && input.scheduledAt.trim() !== ''
        ? new Date(input.scheduledAt).toISOString()
        : null;
    const isFutureSchedule =
      Boolean(input.startImmediately) &&
      scheduledIso !== null &&
      Date.parse(scheduledIso) > Date.now();
    const initialStatus: CampaignStatus = isFutureSchedule
      ? 'scheduled'
      : input.startImmediately
        ? 'running'
        : 'draft';

    this.db.exec('BEGIN');
    try {
      const res = this.db
        .prepare(
          `INSERT INTO campaigns (
            name, list_id, subject_template, body_html_template, body_text_template,
            body_source_type, ai_mode, protected_tokens_json, variants_json, sender_ids_json, attachments_json,
            include_unsubscribe, dedupe_days, scheduled_at, send_window_start, send_window_end,
            status, total_jobs, sent_count, failed_count, skipped_count,
            created_at, started_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?)`
        )
        .run(
          input.name.trim(),
          input.listId,
          input.subjectTemplate,
          input.bodyHtmlTemplate,
          input.bodyTextTemplate,
          input.bodySourceType,
          input.aiMode,
          JSON.stringify(input.protectedTokens ?? []),
          JSON.stringify(input.variants ?? []),
          JSON.stringify(input.senderIds ?? []),
          JSON.stringify(input.attachments ?? []),
          input.includeUnsubscribe ? 1 : 0,
          Math.max(0, Math.round(input.dedupeDays ?? 0)),
          scheduledIso,
          input.sendWindowStart?.trim() || null,
          input.sendWindowEnd?.trim() || null,
          initialStatus,
          now,
          initialStatus === 'running' ? now : null
        );

      const campaignId = Number(res.lastInsertRowid);
      this.populateJobsForCampaign(campaignId, input.listId, now);
      this.recomputeCampaignProgress(campaignId);
      this.db.exec('COMMIT');

      const created = this.getCampaign(campaignId);
      if (!created) throw new Error('Failed to create campaign');
      return created;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public updateCampaign(id: number, input: CampaignUpdateInput): CampaignDTO | null {
    const existing = this.getCampaign(id);
    if (!existing) return null;

    if (existing.status === 'running') {
      throw new Error('Pause the campaign before editing.');
    }
    if (existing.status === 'completed' || existing.status === 'stopped') {
      throw new Error('Completed or stopped campaigns cannot be edited. Use Reuse instead.');
    }

    const nextListId = input.listId ?? existing.listId;
    if (existing.status === 'paused' && nextListId !== existing.listId) {
      throw new Error('Cannot change the recipient list of a paused campaign.');
    }

    const now = new Date().toISOString();
    const nextScheduledAt =
      input.scheduledAt !== undefined
        ? input.scheduledAt && input.scheduledAt.trim() !== ''
          ? new Date(input.scheduledAt).toISOString()
          : null
        : existing.scheduledAt;

    const isFutureSchedule =
      Boolean(input.startImmediately) &&
      nextScheduledAt !== null &&
      Date.parse(nextScheduledAt) > Date.now();

    const nextStatus: CampaignStatus = input.startImmediately
      ? isFutureSchedule
        ? 'scheduled'
        : 'running'
      : existing.status;
    const nextStartedAt =
      nextStatus === 'running' && !existing.startedAt ? now : existing.startedAt;

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `UPDATE campaigns SET
            name = ?, list_id = ?, subject_template = ?, body_html_template = ?,
            body_text_template = ?, body_source_type = ?, ai_mode = ?,
            protected_tokens_json = ?, variants_json = ?, sender_ids_json = ?, attachments_json = ?,
            include_unsubscribe = ?, dedupe_days = ?, scheduled_at = ?,
            send_window_start = ?, send_window_end = ?,
            status = ?, started_at = ?, completed_at = NULL
           WHERE id = ?`
        )
        .run(
          (input.name ?? existing.name).trim(),
          nextListId,
          input.subjectTemplate ?? existing.subjectTemplate,
          input.bodyHtmlTemplate ?? existing.bodyHtmlTemplate,
          input.bodyTextTemplate ?? existing.bodyTextTemplate,
          input.bodySourceType ?? existing.bodySourceType,
          input.aiMode ?? existing.aiMode,
          JSON.stringify(input.protectedTokens ?? existing.protectedTokens),
          JSON.stringify(input.variants ?? existing.variants),
          JSON.stringify(input.senderIds ?? existing.senderIds),
          JSON.stringify(input.attachments ?? existing.attachments),
          (input.includeUnsubscribe ?? existing.includeUnsubscribe) ? 1 : 0,
          Math.max(0, Math.round(input.dedupeDays ?? existing.dedupeDays)),
          nextScheduledAt,
          input.sendWindowStart !== undefined
            ? input.sendWindowStart?.trim() || null
            : existing.sendWindowStart,
          input.sendWindowEnd !== undefined
            ? input.sendWindowEnd?.trim() || null
            : existing.sendWindowEnd,
          nextStatus,
          nextStartedAt,
          id
        );

      if (
        (existing.status === 'draft' || existing.status === 'scheduled') &&
        nextListId !== existing.listId
      ) {
        this.db.prepare('DELETE FROM campaign_jobs WHERE campaign_id = ?').run(id);
        this.populateJobsForCampaign(id, nextListId, now);
      }

      this.recomputeCampaignProgress(id);
      this.db.exec('COMMIT');

      return this.getCampaign(id);
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public setCampaignStatus(id: number, status: CampaignStatus): CampaignDTO | null {
    const existing = this.getCampaign(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    const startedAt =
      status === 'running' && !existing.startedAt ? now : existing.startedAt;
    const completedAt =
      status === 'completed' || status === 'stopped' ? now : null;
    this.db
      .prepare(
        'UPDATE campaigns SET status = ?, started_at = ?, completed_at = ? WHERE id = ?'
      )
      .run(status, startedAt, completedAt, id);
    return this.getCampaign(id);
  }

  public retryFailedJobs(campaignId: number): CampaignDTO | null {
    const existing = this.getCampaign(campaignId);
    if (!existing) return null;
    this.db
      .prepare(
        "UPDATE campaign_jobs SET status = 'pending', error_message = NULL WHERE campaign_id = ? AND status = 'failed'"
      )
      .run(campaignId);
    this.recomputeCampaignProgress(campaignId);
    this.db
      .prepare("UPDATE campaigns SET status = 'running', completed_at = NULL WHERE id = ?")
      .run(campaignId);
    return this.getCampaign(campaignId);
  }

  public deleteCampaign(id: number): boolean {
    const res = this.db.prepare('DELETE FROM campaigns WHERE id = ?').run(id);
    return res.changes > 0;
  }

  public getReferencedAttachmentStoredNames(): Set<string> {
    const rows = this.db
      .prepare('SELECT attachments_json FROM campaigns')
      .all() as Array<{ attachments_json: string }>;
    const set = new Set<string>();
    for (const r of rows) {
      try {
        const list = JSON.parse(r.attachments_json || '[]') as AttachmentRef[];
        for (const item of list) {
          if (item.storedName) set.add(item.storedName);
        }
      } catch {
        // Ignore malformed json
      }
    }
    return set;
  }

  public promoteDueScheduledCampaigns(nowIso = new Date().toISOString()): number {
    const res = this.db
      .prepare(
        `UPDATE campaigns
         SET status = 'running', started_at = COALESCE(started_at, ?)
         WHERE status = 'scheduled' AND scheduled_at IS NOT NULL AND scheduled_at <= ?`
      )
      .run(nowIso, nowIso);
    return Number(res.changes ?? 0);
  }

  public wasRecipientEmailedRecently(
    email: string,
    dedupeDays: number,
    excludeCampaignId: number
  ): boolean {
    if (dedupeDays <= 0) return false;
    const cutoff = new Date(Date.now() - dedupeDays * 86_400_000).toISOString();
    const row = this.db
      .prepare(
        `SELECT id FROM campaign_jobs
         WHERE recipient_email = ? AND status = 'sent' AND sent_at >= ? AND campaign_id != ?
         LIMIT 1`
      )
      .get(email.trim().toLowerCase(), cutoff, excludeCampaignId);
    return Boolean(row);
  }

  public getRunningCampaigns(): CampaignDTO[] {
    const rows = this.db
      .prepare(
        `SELECT c.*, rl.name AS list_name
         FROM campaigns c
         LEFT JOIN recipient_lists rl ON rl.id = c.list_id
         WHERE c.status = 'running'
         ORDER BY c.id ASC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapCampaignRow(r));
  }

  public claimNextPendingJob(campaignId: number): InternalCampaignJob | null {
    const row = this.db
      .prepare(
        `SELECT * FROM campaign_jobs
         WHERE campaign_id = ? AND status = 'pending'
         ORDER BY id ASC
         LIMIT 1`
      )
      .get(campaignId) as Record<string, unknown> | undefined;

    if (!row) return null;

    const jobId = Number(row.id);
    this.db
      .prepare("UPDATE campaign_jobs SET status = 'processing', attempts = attempts + 1 WHERE id = ?")
      .run(jobId);

    return {
      id: jobId,
      campaignId: Number(row.campaign_id),
      recipientEmail: String(row.recipient_email),
      variables: JSON.parse(String(row.variables_json || '{}')),
      senderId: row.sender_id ? Number(row.sender_id) : null,
      senderEmail: row.sender_email ? String(row.sender_email) : null,
      status: 'processing',
      finalSubject: row.final_subject ? String(row.final_subject) : null,
      finalBodyPreview: row.final_body_preview ? String(row.final_body_preview) : null,
      aiUsed: row.ai_used ? String(row.ai_used) : null,
      errorMessage: row.error_message ? String(row.error_message) : null,
      attempts: Number(row.attempts) + 1,
      sentAt: row.sent_at ? String(row.sent_at) : null,
      createdAt: String(row.created_at),
    };
  }

  public completeJobSuccess(params: {
    jobId: number;
    campaignId: number;
    senderId: number;
    senderEmail: string;
    finalSubject: string;
    finalBodyPreview: string;
    aiUsed: string;
  }): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE campaign_jobs SET
          status = 'sent', sender_id = ?, sender_email = ?,
          final_subject = ?, final_body_preview = ?, ai_used = ?,
          error_message = NULL, sent_at = ?
         WHERE id = ?`
      )
      .run(
        params.senderId,
        params.senderEmail,
        params.finalSubject,
        params.finalBodyPreview.slice(0, 400),
        params.aiUsed,
        now,
        params.jobId
      );
    this.recomputeCampaignProgress(params.campaignId);
  }

  public completeJobFailure(params: {
    jobId: number;
    campaignId: number;
    senderId?: number;
    senderEmail?: string;
    errorMessage: string;
    status?: 'failed' | 'skipped';
  }): void {
    this.db
      .prepare(
        `UPDATE campaign_jobs SET
          status = ?, sender_id = COALESCE(?, sender_id),
          sender_email = COALESCE(?, sender_email),
          error_message = ?
         WHERE id = ?`
      )
      .run(
        params.status ?? 'failed',
        params.senderId ?? null,
        params.senderEmail ?? null,
        params.errorMessage.slice(0, 500),
        params.jobId
      );
    this.recomputeCampaignProgress(params.campaignId);
  }

  public requeueJob(jobId: number, campaignId: number, errorMessage: string): void {
    this.db
      .prepare(
        `UPDATE campaign_jobs SET status = 'pending', error_message = ? WHERE id = ?`
      )
      .run(errorMessage.slice(0, 500), jobId);
    this.recomputeCampaignProgress(campaignId);
  }

  public recomputeCampaignProgress(campaignId: number): void {
    const counts = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent_count,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
           SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END) AS skipped_count,
           SUM(CASE WHEN status IN ('pending', 'processing') THEN 1 ELSE 0 END) AS pending_count
         FROM campaign_jobs
         WHERE campaign_id = ?`
      )
      .get(campaignId) as Record<string, unknown>;

    const total = Number(counts.total ?? 0);
    const sent = Number(counts.sent_count ?? 0);
    const failed = Number(counts.failed_count ?? 0);
    const skipped = Number(counts.skipped_count ?? 0);
    const pending = Number(counts.pending_count ?? 0);

    const campaignRow = this.db
      .prepare('SELECT status FROM campaigns WHERE id = ?')
      .get(campaignId) as { status: string } | undefined;

    const shouldComplete =
      campaignRow &&
      (campaignRow.status === 'running' || campaignRow.status === 'draft') &&
      total > 0 &&
      pending === 0;

    if (shouldComplete && campaignRow.status === 'running') {
      this.db
        .prepare(
          `UPDATE campaigns SET
            total_jobs = ?, sent_count = ?, failed_count = ?, skipped_count = ?,
            status = 'completed', completed_at = ?
           WHERE id = ?`
        )
        .run(total, sent, failed, skipped, new Date().toISOString(), campaignId);
    } else {
      this.db
        .prepare(
          `UPDATE campaigns SET total_jobs = ?, sent_count = ?, failed_count = ?, skipped_count = ? WHERE id = ?`
        )
        .run(total, sent, failed, skipped, campaignId);
    }
  }

  public listCampaignJobs(campaignId: number, limit = 150): CampaignJobDTO[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM campaign_jobs
         WHERE campaign_id = ?
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(campaignId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      campaignId: Number(r.campaign_id),
      recipientEmail: String(r.recipient_email),
      senderId: r.sender_id ? Number(r.sender_id) : null,
      senderEmail: r.sender_email ? String(r.sender_email) : null,
      status: r.status as CampaignJobStatus,
      finalSubject: r.final_subject ? String(r.final_subject) : null,
      finalBodyPreview: r.final_body_preview ? String(r.final_body_preview) : null,
      aiUsed: r.ai_used ? String(r.ai_used) : null,
      errorMessage: r.error_message ? String(r.error_message) : null,
      attempts: Number(r.attempts),
      sentAt: r.sent_at ? String(r.sent_at) : null,
      createdAt: String(r.created_at),
    }));
  }

  public exportCleanedListRows(
    listId: number,
    mode: 'clean' | 'all' | 'invalid' = 'clean'
  ): {
    list: RecipientListSummary;
    columns: string[];
    rows: Array<{ email: string; name: string; variables: Record<string, string> }>;
    counts: {
      total: number;
      exported: number;
      excludedInvalid: number;
      excludedSuppressed: number;
    };
  } | null {
    const list = this.getRecipientList(listId);
    if (!list) return null;

    const allRows = this.getRecipientsByList(listId, 100000);
    const excludedInvalid = allRows.filter((r) => !r.isValid).length;
    const excludedSuppressed = allRows.filter((r) => r.isValid && r.isSuppressed).length;

    const filtered = allRows.filter((r) => {
      if (mode === 'all') return true;
      if (mode === 'invalid') return !r.isValid;
      return r.isValid && !r.isSuppressed;
    });

    return {
      list,
      columns: list.columns,
      rows: filtered.map((r) => ({
        email: r.email,
        name: r.name,
        variables: r.variables,
      })),
      counts: {
        total: allRows.length,
        exported: filtered.length,
        excludedInvalid,
        excludedSuppressed,
      },
    };
  }

  public exportCleanedCampaignRows(
    campaignId: number,
    mode: 'clean' | 'sent_only' = 'clean'
  ): {
    campaign: CampaignDTO;
    columns: string[];
    rows: Array<{ email: string; name: string; variables: Record<string, string> }>;
    counts: {
      total: number;
      exported: number;
      excludedFailed: number;
      excludedSkipped: number;
      excludedSuppressed: number;
      excludedInvalid: number;
      excludedPending: number;
    };
  } | null {
    const campaign = this.getCampaign(campaignId);
    if (!campaign) return null;

    const list = this.getRecipientList(campaign.listId);
    const suppressedSet = new Set(
      this.listSuppressions().map((s) => s.email.toLowerCase())
    );

    const jobRows = this.db
      .prepare(
        `SELECT cj.recipient_email, cj.status, cj.variables_json,
                r.name AS recipient_name, r.is_valid AS recipient_valid
         FROM campaign_jobs cj
         LEFT JOIN recipients r ON r.id = cj.recipient_id
         WHERE cj.campaign_id = ?
         ORDER BY cj.id ASC`
      )
      .all(campaignId) as Array<Record<string, unknown>>;

    let excludedFailed = 0;
    let excludedSkipped = 0;
    let excludedSuppressed = 0;
    let excludedInvalid = 0;
    let excludedPending = 0;

    const exportedRows: Array<{
      email: string;
      name: string;
      variables: Record<string, string>;
    }> = [];
    const seenEmails = new Set<string>();

    for (const jr of jobRows) {
      const email = String(jr.recipient_email ?? '').trim();
      const emailLower = email.toLowerCase();
      const status = String(jr.status ?? '');

      if (status === 'failed') {
        excludedFailed++;
        continue;
      }
      if (status === 'skipped') {
        excludedSkipped++;
        continue;
      }
      if (mode === 'sent_only' && status !== 'sent') {
        excludedPending++;
        continue;
      }
      if (suppressedSet.has(emailLower)) {
        excludedSuppressed++;
        continue;
      }
      if (jr.recipient_valid !== null && jr.recipient_valid !== undefined && !Boolean(jr.recipient_valid)) {
        excludedInvalid++;
        continue;
      }
      if (!email || seenEmails.has(emailLower)) {
        continue;
      }
      seenEmails.add(emailLower);

      const vars = JSON.parse(String(jr.variables_json || '{}')) as Record<string, string>;
      exportedRows.push({
        email,
        name: String(jr.recipient_name ?? vars.name ?? vars.Name ?? ''),
        variables: vars,
      });
    }

    return {
      campaign,
      columns: list?.columns ?? [],
      rows: exportedRows,
      counts: {
        total: jobRows.length,
        exported: exportedRows.length,
        excludedFailed,
        excludedSkipped,
        excludedSuppressed,
        excludedInvalid,
        excludedPending,
      },
    };
  }
}
