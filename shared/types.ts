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

export type AIMode = 'none' | 'spintax' | 'ollama' | 'openai_compatible';

export type BodySourceType = 'editor' | 'html' | 'txt' | 'md' | 'docx';

export type CampaignStatus =
  | 'draft'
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
  senderIds: number[];
  attachments: AttachmentRef[];
  includeUnsubscribe: boolean;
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
  senderIds: number[];
  attachments?: AttachmentRef[];
  includeUnsubscribe: boolean;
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
  senderIds?: number[];
  attachments?: AttachmentRef[];
  includeUnsubscribe?: boolean;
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
  enabledSenders: number;
  totalSentToday: number;
  totalDailyCapacity: number;
  lanUrls: string[];
  port: number;
}
