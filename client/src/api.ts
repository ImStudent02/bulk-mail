import type {
  AIConfigDTO,
  AIConfigUpdateInput,
  AIMode,
  AttachmentRef,
  AuthStatusDTO,
  CampaignCreateInput,
  CampaignDTO,
  CampaignJobDTO,
  CampaignUpdateInput,
  CampaignVariant,
  ContentLintWarning,
  DnsCheckResult,
  DomainVerifySummary,
  ImapSyncResult,
  LocalLlamaStatusDTO,
  ParsedEmailBody,
  ParsedListPreview,
  RecipientListSummary,
  RecipientRow,
  SenderDTO,
  SenderPresetInfo,
  SenderUpsertInput,
  SuppressionDTO,
  SystemStatusDTO,
  TemplateDTO,
} from '../../shared/types';

export class UnauthorizedError extends Error {
  constructor(message = 'Passcode required') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const isFormData = options?.body instanceof FormData;
  const headers: Record<string, string> = isFormData
    ? {}
    : { 'Content-Type': 'application/json' };

  const res = await fetch(url, {
    credentials: 'include',
    ...options,
    headers: {
      ...headers,
      ...(options?.headers as Record<string, string> | undefined),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    throw new UnauthorizedError(data.error || 'Passcode required');
  }
  if (!res.ok) {
    throw new Error(data.error || data.message || `Request failed (${res.status})`);
  }
  return data as T;
}

async function downloadCsvFromEndpoint(
  url: string,
  fallbackFilename: string
): Promise<{ filename: string; exportedCount: number; excludedCount: number }> {
  const res = await fetch(url, { credentials: 'include' });
  if (res.status === 401) {
    throw new UnauthorizedError('Passcode required');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || data.message || `Export failed (${res.status})`);
  }

  const blob = await res.blob();
  const disp = res.headers.get('Content-Disposition') || '';
  const nameMatch = disp.match(/filename="([^"]+)"/i);
  const filename = nameMatch ? nameMatch[1] : fallbackFilename;
  const exportedCount = Number(res.headers.get('X-Export-Count') ?? 0);
  const excludedCount = Number(res.headers.get('X-Excluded-Count') ?? 0);

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);

  return { filename, exportedCount, excludedCount };
}

export interface PreviewOutputItem {
  subject: string;
  bodyText: string;
  bodyHtml: string;
  providerLabel: string;
  fallbackUsed: boolean;
  note?: string;
}

export const api = {
  // Auth
  getAuthStatus: () => apiFetch<AuthStatusDTO>('/api/auth/status'),
  loginPasscode: (passcode: string) =>
    apiFetch<{ ok: boolean; authenticated: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),
  logoutPasscode: () =>
    apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  setPasscode: (passcode: string | null) =>
    apiFetch<{ passcodeEnabled: boolean }>('/api/auth/passcode', {
      method: 'PUT',
      body: JSON.stringify({ passcode }),
    }),

  getSystemStatus: () => apiFetch<SystemStatusDTO>('/api/system/status'),
  getQrSvg: (url: string) =>
    apiFetch<{ url: string; svg: string }>(
      `/api/system/qr?url=${encodeURIComponent(url)}`
    ),
  setGlobalPause: (paused: boolean) =>
    apiFetch<{ globalPaused: boolean }>('/api/system/pause', {
      method: 'POST',
      body: JSON.stringify({ paused }),
    }),
  getPresets: () => apiFetch<SenderPresetInfo[]>('/api/presets'),

  // Senders
  listSenders: () => apiFetch<SenderDTO[]>('/api/senders'),
  createSender: (input: SenderUpsertInput) =>
    apiFetch<SenderDTO>('/api/senders', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateSender: (id: number, input: Partial<SenderUpsertInput>) =>
    apiFetch<SenderDTO>(`/api/senders/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  toggleSender: (id: number, enabled: boolean) =>
    apiFetch<SenderDTO>(`/api/senders/${id}/toggle`, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }),
  resetSenderCounter: (id: number) =>
    apiFetch<SenderDTO>(`/api/senders/${id}/reset-counter`, {
      method: 'POST',
    }),
  testSender: (id: number) =>
    apiFetch<{ ok: boolean; message: string }>(`/api/senders/${id}/test`, {
      method: 'POST',
    }),
  testSenderConnection: (input: Partial<SenderUpsertInput> & { id?: number }) =>
    apiFetch<{ ok: boolean; message: string }>('/api/senders/test-connection', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  deleteSender: (id: number) =>
    apiFetch<{ ok: boolean }>(`/api/senders/${id}`, { method: 'DELETE' }),
  checkSenderDns: (id: number) =>
    apiFetch<DnsCheckResult>(`/api/senders/${id}/dns-check`),
  syncSenderImap: (id: number) =>
    apiFetch<ImapSyncResult>(`/api/senders/${id}/sync-imap`, { method: 'POST' }),
  lintContent: (input: {
    subject: string;
    bodyText: string;
    bodyHtml: string;
    listId?: number;
    includeUnsubscribe: boolean;
    attachments?: AttachmentRef[];
  }) =>
    apiFetch<{ warnings: ContentLintWarning[] }>('/api/deliverability/lint', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  // Lists
  listRecipientLists: () => apiFetch<RecipientListSummary[]>('/api/lists'),
  getListRecipients: (id: number, limit = 10000) =>
    apiFetch<{ list: RecipientListSummary; recipients: RecipientRow[] }>(
      `/api/lists/${id}/recipients?limit=${limit}`
    ),
  updateListRecipient: (
    listId: number,
    recipientId: number,
    input: { email?: string; name?: string }
  ) =>
    apiFetch<{ list: RecipientListSummary; recipient: RecipientRow }>(
      `/api/lists/${listId}/recipients/${recipientId}`,
      {
        method: 'PUT',
        body: JSON.stringify(input),
      }
    ),
  deleteListRecipient: (listId: number, recipientId: number) =>
    apiFetch<{ list: RecipientListSummary }>(
      `/api/lists/${listId}/recipients/${recipientId}`,
      {
        method: 'DELETE',
      }
    ),
  bulkDeleteListRecipients: (listId: number, recipientIds: number[]) =>
    apiFetch<{ list: RecipientListSummary; deletedCount: number }>(
      `/api/lists/${listId}/recipients/bulk-delete`,
      {
        method: 'POST',
        body: JSON.stringify({ recipientIds }),
      }
    ),
  bulkUpdateListRecipients: (
    listId: number,
    updates: Array<{ id: number; email?: string; name?: string }>
  ) =>
    apiFetch<{
      list: RecipientListSummary;
      updated: RecipientRow[];
      skippedDuplicates: string[];
    }>(`/api/lists/${listId}/recipients/bulk-update`, {
      method: 'POST',
      body: JSON.stringify({ updates }),
    }),
  previewList: (formData: FormData) =>
    apiFetch<ParsedListPreview>('/api/lists/preview', {
      method: 'POST',
      body: formData,
    }),
  importList: (formData: FormData) =>
    apiFetch<{ list: RecipientListSummary; preview: ParsedListPreview }>(
      '/api/lists/import',
      {
        method: 'POST',
        body: formData,
      }
    ),
  deleteList: (id: number) =>
    apiFetch<{ ok: boolean }>(`/api/lists/${id}`, { method: 'DELETE' }),
  verifyListDomains: (id: number) =>
    apiFetch<DomainVerifySummary>(`/api/lists/${id}/verify-domains`, {
      method: 'POST',
    }),
  exportListCsv: (id: number, mode: 'clean' | 'all' | 'invalid' = 'clean') =>
    downloadCsvFromEndpoint(
      `/api/lists/${id}/export?mode=${encodeURIComponent(mode)}`,
      `list-${id}-${mode}.csv`
    ),

  // Suppressions
  listSuppressions: () => apiFetch<SuppressionDTO[]>('/api/suppressions'),
  addSuppression: (email: string, reason = 'manual') =>
    apiFetch<SuppressionDTO>('/api/suppressions', {
      method: 'POST',
      body: JSON.stringify({ email, reason }),
    }),
  removeSuppression: (id: number) =>
    apiFetch<{ ok: boolean }>(`/api/suppressions/${id}`, { method: 'DELETE' }),
  bulkAddSuppressions: (emails: string[], reason = 'manual') =>
    apiFetch<{ ok: boolean; addedCount: number }>('/api/suppressions/bulk-add', {
      method: 'POST',
      body: JSON.stringify({ emails, reason }),
    }),
  bulkRemoveSuppressions: (ids: number[]) =>
    apiFetch<{ ok: boolean; deletedCount: number }>('/api/suppressions/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),

  // Body files & templates
  parseBodyFile: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiFetch<ParsedEmailBody>('/api/body/parse', {
      method: 'POST',
      body: fd,
    });
  },
  listTemplates: () => apiFetch<TemplateDTO[]>('/api/templates'),
  createTemplate: (input: {
    name: string;
    subject: string;
    bodyHtml: string;
    bodyText: string;
    sourceType: string;
    sourceFilename?: string | null;
  }) =>
    apiFetch<TemplateDTO>('/api/templates', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  deleteTemplate: (id: number) =>
    apiFetch<{ ok: boolean }>(`/api/templates/${id}`, { method: 'DELETE' }),

  // Attachments
  uploadAttachments: (files: File[]) => {
    const fd = new FormData();
    for (const file of files) {
      fd.append('files', file);
    }
    return apiFetch<{ attachments: AttachmentRef[] }>('/api/attachments', {
      method: 'POST',
      body: fd,
    });
  },
  deleteAttachment: (storedName: string) =>
    apiFetch<{ ok: boolean }>(`/api/attachments/${encodeURIComponent(storedName)}`, {
      method: 'DELETE',
    }),

  // AI
  getAIConfig: () => apiFetch<AIConfigDTO>('/api/ai/config'),
  updateAIConfig: (input: AIConfigUpdateInput) =>
    apiFetch<AIConfigDTO>('/api/ai/config', {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  testAI: (override?: Partial<AIConfigUpdateInput>) =>
    apiFetch<{ ok: boolean; message: string; models?: string[] }>('/api/ai/test', {
      method: 'POST',
      body: JSON.stringify(override ?? {}),
    }),
  previewAI: (input: {
    subjectTemplate: string;
    bodyHtmlTemplate: string;
    bodyTextTemplate: string;
    aiMode: AIMode;
    protectedTokens: string[];
    variants?: CampaignVariant[];
    sampleVariables: Record<string, string>;
    recipientEmail?: string;
    includeUnsubscribe: boolean;
    count?: number;
  }) =>
    apiFetch<{ previews: PreviewOutputItem[] }>('/api/ai/preview', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  generateVariants: (input: {
    subjectTemplate: string;
    bodyHtmlTemplate: string;
    bodyTextTemplate: string;
    protectedTokens: string[];
    listId?: number;
    generatorMode?: 'spintax' | 'ollama' | 'openai_compatible';
    count?: number;
  }) =>
    apiFetch<{ variants: CampaignVariant[] }>('/api/ai/generate-variants', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  generateVariantsStream: async (
    input: {
      subjectTemplate: string;
      bodyHtmlTemplate: string;
      bodyTextTemplate: string;
      protectedTokens: string[];
      listId?: number;
      generatorMode?: 'spintax' | 'ollama' | 'openai_compatible';
      count?: number;
    },
    options: {
      signal?: AbortSignal;
      onVariant: (variant: CampaignVariant, current: number, total: number) => void;
    }
  ): Promise<{ variants: CampaignVariant[]; stoppedEarly: boolean }> => {
    const res = await fetch('/api/ai/generate-variants', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      signal: options.signal,
      body: JSON.stringify({ ...input, stream: true }),
    });

    if (res.status === 401) {
      throw new UnauthorizedError('Passcode required');
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    if (!res.body) {
      const data = (await res.json()) as { variants: CampaignVariant[] };
      data.variants.forEach((v, i) => options.onVariant(v, i + 1, data.variants.length));
      return { variants: data.variants, stoppedEarly: false };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const collected: CampaignVariant[] = [];

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const msg = JSON.parse(trimmed) as
        | { type: 'variant'; variant: CampaignVariant; current: number; total: number }
        | { type: 'done'; count: number }
        | { type: 'error'; error: string };

      if (msg.type === 'variant') {
        collected.push(msg.variant);
        options.onVariant(msg.variant, msg.current, msg.total);
      } else if (msg.type === 'error') {
        throw new Error(msg.error || 'Variant generation failed');
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nlIndex = buffer.indexOf('\n');
        while (nlIndex !== -1) {
          const line = buffer.slice(0, nlIndex);
          buffer = buffer.slice(nlIndex + 1);
          handleLine(line);
          nlIndex = buffer.indexOf('\n');
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        handleLine(buffer);
      }
      return { variants: collected, stoppedEarly: false };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { variants: collected, stoppedEarly: true };
      }
      throw err;
    }
  },
  getLlamaStatus: () => apiFetch<LocalLlamaStatusDTO>('/api/ai/llama/status'),
  startLlama: (input?: {
    modelRelativePath?: string;
    port?: number;
    ctxSize?: number;
    threads?: number;
    autoApplyConfig?: boolean;
  }) =>
    apiFetch<{ status: LocalLlamaStatusDTO; aiConfig: AIConfigDTO }>(
      '/api/ai/llama/start',
      {
        method: 'POST',
        body: JSON.stringify(input ?? {}),
      }
    ),
  stopLlama: () =>
    apiFetch<{ status: LocalLlamaStatusDTO }>('/api/ai/llama/stop', {
      method: 'POST',
    }),

  // Campaigns
  listCampaigns: () => apiFetch<CampaignDTO[]>('/api/campaigns'),
  getCampaignJobs: (id: number, limit = 500) =>
    apiFetch<CampaignJobDTO[]>(`/api/campaigns/${id}/jobs?limit=${limit}`),
  createCampaign: (input: CampaignCreateInput) =>
    apiFetch<CampaignDTO>('/api/campaigns', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateCampaign: (id: number, input: CampaignUpdateInput) =>
    apiFetch<CampaignDTO>(`/api/campaigns/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  startCampaign: (id: number) =>
    apiFetch<CampaignDTO>(`/api/campaigns/${id}/start`, { method: 'POST' }),
  pauseCampaign: (id: number) =>
    apiFetch<CampaignDTO>(`/api/campaigns/${id}/pause`, { method: 'POST' }),
  resumeCampaign: (id: number) =>
    apiFetch<CampaignDTO>(`/api/campaigns/${id}/resume`, { method: 'POST' }),
  stopCampaign: (id: number) =>
    apiFetch<CampaignDTO>(`/api/campaigns/${id}/stop`, { method: 'POST' }),
  retryFailedCampaign: (id: number) =>
    apiFetch<CampaignDTO>(`/api/campaigns/${id}/retry-failed`, { method: 'POST' }),
  exportCampaignCleanCsv: (id: number, mode: 'clean' | 'sent_only' = 'clean') =>
    downloadCsvFromEndpoint(
      `/api/campaigns/${id}/export-clean?mode=${encodeURIComponent(mode)}`,
      `campaign-${id}-cleaned-list.csv`
    ),
  deleteCampaign: (id: number) =>
    apiFetch<{ ok: boolean }>(`/api/campaigns/${id}`, { method: 'DELETE' }),
  sendTestEmail: (input: {
    senderId: number;
    testEmail: string;
    subjectTemplate: string;
    bodyHtmlTemplate: string;
    bodyTextTemplate: string;
    aiMode: AIMode;
    protectedTokens: string[];
    variants?: CampaignVariant[];
    sampleVariables: Record<string, string>;
    includeUnsubscribe: boolean;
    attachments?: AttachmentRef[];
  }) =>
    apiFetch<{ ok: boolean; message: string; preview?: PreviewOutputItem }>(
      '/api/campaigns/send-test',
      {
        method: 'POST',
        body: JSON.stringify(input),
      }
    ),
};
