export type SenderPresetId =
  | 'gmail'
  | 'outlook'
  | 'zoho'
  | 'brevo'
  | 'mailjet'
  | 'custom';

export type SenderStatus =
  | 'idle'
  | 'sending'
  | 'paused'
  | 'limit_reached'
  | 'error';

export type AIMode =
  | 'none'
  | 'spintax'
  | 'ollama'
  | 'openai_compatible'
  | 'variant_pool';

export interface CampaignVariant {
  id: string;
  subject: string;
  bodyText: string;
  bodyHtml: string;
  approved: boolean;
  source: string;
  validationWarnings: string[];
  createdAt: string;
}

export interface LocalModelFileDTO {
  filename: string;
  relativePath: string;
  sizeBytes: number;
}

export interface LocalLlamaStatusDTO {
  binaryFound: boolean;
  binaryPath: string | null;
  modelsDir: string;
  models: LocalModelFileDTO[];
  running: boolean;
  pid: number | null;
  port: number;
  endpointUrl: string;
  activeModel: string | null;
  lastError: string | null;
  logs: string[];
}

export type BodySourceType = 'editor' | 'html' | 'txt' | 'md' | 'docx';

export type CampaignStatus =
  | 'draft'
  | 'scheduled'
  | 'running'
  | 'paused'
  | 'completed'
  | 'stopped';

export type CampaignJobStatus =
  | 'pending'
  | 'processing'
  | 'sent'
  | 'failed'
  | 'skipped';

export interface SenderPresetInfo {
  id: SenderPresetId;
  label: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  defaultDailyLimit: number;
  hint: string;
}

export interface SenderDTO {
  id: number;
  name: string;
  email: string;
  replyTo: string;
  providerPreset: SenderPresetId;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  hasPassword: boolean;
  dailyLimit: number;
  effectiveDailyLimit: number;
  warmupEnabled: boolean;
  warmupStartDate: string | null;
  warmupBaseLimit: number;
  warmupDailyIncrement: number;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  lastImapSyncAt: string | null;
  sentToday: number;
  sentTodayDate: string;
  minDelaySec: number;
  maxDelaySec: number;
  enabled: boolean;
  status: SenderStatus;
  lastError: string | null;
  lastSentAt: string | null;
  cooldownUntil: string | null;
  createdAt: string;
}

export interface SenderUpsertInput {
  name: string;
  email: string;
  replyTo?: string;
  providerPreset: SenderPresetId;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass?: string;
  dailyLimit: number;
  warmupEnabled?: boolean;
  warmupBaseLimit?: number;
  warmupDailyIncrement?: number;
  imapHost?: string;
  imapPort?: number;
  imapSecure?: boolean;
  minDelaySec: number;
  maxDelaySec: number;
  enabled?: boolean;
}

export interface RecipientListSummary {
  id: number;
  name: string;
  sourceFilename: string;
  totalCount: number;
  validCount: number;
  columns: string[];
  createdAt: string;
}

export interface RecipientRow {
  id?: number;
  email: string;
  name: string;
  variables: Record<string, string>;
  isValid: boolean;
  isSuppressed?: boolean;
  qualityWarning?: string;
  suggestedEmail?: string;
}

export interface ParsedListPreview {
  filename: string;
  sheetNames: string[];
  selectedSheet: string;
  columns: string[];
  detectedEmailColumn: string;
  detectedNameColumn: string;
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  suppressedCount: number;
  warningCount?: number;
  sampleRows: RecipientRow[];
}

export interface ParsedEmailBody {
  suggestedSubject: string;
  bodyHtml: string;
  bodyText: string;
  sourceType: BodySourceType;
  sourceFilename: string;
  detectedVariables: string[];
}

export interface TemplateDTO {
  id: number;
  name: string;
  subject: string;
  bodyHtml: string;
  bodyText: string;
  sourceType: BodySourceType;
  sourceFilename: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AIConfigDTO {
  mode: AIMode;
  providerName: string;
  endpointUrl: string;
  model: string;
  hasApiKey: boolean;
  systemPrompt: string;
  temperature: number;
  fallbackToTemplate: boolean;
}

export interface AIConfigUpdateInput {
  mode: AIMode;
  providerName?: string;
  endpointUrl?: string;
  model?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  systemPrompt?: string;
  temperature?: number;
  fallbackToTemplate?: boolean;
}

export interface AttachmentRef {
  id: string;
  filename: string;
  storedName: string;
  contentType: string;
  size: number;
}

export interface CampaignDTO {
  id: number;
  name: string;
  listId: number;
  listName: string;
  subjectTemplate: string;
  bodyHtmlTemplate: string;
  bodyTextTemplate: string;
  bodySourceType: BodySourceType;
  aiMode: AIMode;
  protectedTokens: string[];
  variants: CampaignVariant[];
  senderIds: number[];
  attachments: AttachmentRef[];
  includeUnsubscribe: boolean;
  dedupeDays: number;
  scheduledAt: string | null;
  sendWindowStart: string | null;
  sendWindowEnd: string | null;
  status: CampaignStatus;
  totalJobs: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
  pendingCount: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface CampaignCreateInput {
  name: string;
  listId: number;
  subjectTemplate: string;
  bodyHtmlTemplate: string;
  bodyTextTemplate: string;
  bodySourceType: BodySourceType;
  aiMode: AIMode;
  protectedTokens: string[];
  variants?: CampaignVariant[];
  senderIds: number[];
  attachments?: AttachmentRef[];
  includeUnsubscribe: boolean;
  dedupeDays?: number;
  scheduledAt?: string | null;
  sendWindowStart?: string | null;
  sendWindowEnd?: string | null;
  startImmediately?: boolean;
}

export interface CampaignUpdateInput {
  name?: string;
  listId?: number;
  subjectTemplate?: string;
  bodyHtmlTemplate?: string;
  bodyTextTemplate?: string;
  bodySourceType?: BodySourceType;
  aiMode?: AIMode;
  protectedTokens?: string[];
  variants?: CampaignVariant[];
  senderIds?: number[];
  attachments?: AttachmentRef[];
  includeUnsubscribe?: boolean;
  dedupeDays?: number;
  scheduledAt?: string | null;
  sendWindowStart?: string | null;
  sendWindowEnd?: string | null;
  startImmediately?: boolean;
}

export interface CampaignJobDTO {
  id: number;
  campaignId: number;
  recipientEmail: string;
  senderId: number | null;
  senderEmail: string | null;
  status: CampaignJobStatus;
  finalSubject: string | null;
  finalBodyPreview: string | null;
  aiUsed: string | null;
  errorMessage: string | null;
  attempts: number;
  sentAt: string | null;
  createdAt: string;
}

export interface SuppressionDTO {
  id: number;
  email: string;
  reason: string;
  createdAt: string;
}

export interface SystemStatusDTO {
  globalPaused: boolean;
  workerRunning: boolean;
  activeCampaigns: number;
  scheduledCampaigns: number;
  enabledSenders: number;
  totalSentToday: number;
  totalDailyCapacity: number;
  passcodeEnabled: boolean;
  lanUrls: string[];
  port: number;
}

export interface DnsCheckResult {
  domain: string;
  isFreeWebmail: boolean;
  mxOk: boolean;
  mxRecords: string[];
  spfOk: boolean;
  spfRecord: string | null;
  dmarcOk: boolean;
  dmarcRecord: string | null;
  summary: string;
}

export interface ContentLintWarning {
  severity: 'warning' | 'info';
  code: string;
  message: string;
}

export interface ImapSyncResult {
  ok: boolean;
  checkedMessages: number;
  bouncesAdded: number;
  unsubscribesAdded: number;
  details: string[];
  message: string;
}

export interface DomainVerifySummary {
  list: RecipientListSummary;
  checkedDomains: number;
  deadDomainCount: number;
  deadRecipientCount: number;
  timeoutDomains: number;
  deadRecipients: Array<{
    id: number;
    email: string;
    domain: string;
    reason: string;
  }>;
}

export interface AuthStatusDTO {
  passcodeEnabled: boolean;
  authenticated: boolean;
}
