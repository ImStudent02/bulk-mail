import type {
  AIConfigDTO,
  AIConfigUpdateInput,
  AIMode,
  AttachmentRef,
  CampaignCreateInput,
  CampaignDTO,
  CampaignJobDTO,
  CampaignUpdateInput,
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

async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const isFormData = options?.body instanceof FormData;
  const headers: Record<string, string> = isFormData
    ? {}
    : { 'Content-Type': 'application/json' };

  const res = await fetch(url, {
    ...options,
    headers: {
      ...headers,
      ...(options?.headers as Record<string, string> | undefined),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || data.message || `Request failed (${res.status})`);
  }
  return data as T;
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
  getSystemStatus: () => apiFetch<SystemStatusDTO>('/api/system/status'),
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

  // Lists
  listRecipientLists: () => apiFetch<RecipientListSummary[]>('/api/lists'),
  getListRecipients: (id: number) =>
    apiFetch<{ list: RecipientListSummary; recipients: RecipientRow[] }>(
      `/api/lists/${id}/recipients`
    ),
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

  // Suppressions
  listSuppressions: () => apiFetch<SuppressionDTO[]>('/api/suppressions'),
  addSuppression: (email: string, reason = 'manual') =>
    apiFetch<SuppressionDTO>('/api/suppressions', {
      method: 'POST',
      body: JSON.stringify({ email, reason }),
    }),
  removeSuppression: (id: number) =>
    apiFetch<{ ok: boolean }>(`/api/suppressions/${id}`, { method: 'DELETE' }),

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
    sampleVariables: Record<string, string>;
    recipientEmail?: string;
    includeUnsubscribe: boolean;
    count?: number;
  }) =>
    apiFetch<{ previews: PreviewOutputItem[] }>('/api/ai/preview', {
      method: 'POST',
      body: JSON.stringify(input),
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
