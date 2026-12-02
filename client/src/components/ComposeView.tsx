import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  FileText,
  Play,
  Save,
  Send,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import type {
  AIConfigDTO,
  AIMode,
  BodySourceType,
  RecipientListSummary,
  SenderDTO,
  TemplateDTO,
} from '../../../shared/types';
import { api, PreviewOutputItem } from '../api';

interface ComposeViewProps {
  lists: RecipientListSummary[];
  senders: SenderDTO[];
  templates: TemplateDTO[];
  aiConfig: AIConfigDTO | null;
  onRefresh: () => Promise<void>;
  onCampaignCreated: () => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export const ComposeView: React.FC<ComposeViewProps> = ({
  lists,
  senders,
  templates,
  aiConfig,
  onRefresh,
  onCampaignCreated,
  onToast,
}) => {
  // Left 50%: List selection or quick upload
  const [listMode, setListMode] = useState<'existing' | 'upload'>(
    lists.length > 0 ? 'existing' : 'upload'
  );
  const [selectedListId, setSelectedListId] = useState<number>(lists[0]?.id ?? 0);
  const [quickListName, setQuickListName] = useState('');
  const [quickListFile, setQuickListFile] = useState<File | null>(null);
  const [quickRawText, setQuickRawText] = useState('');
  const [importingList, setImportingList] = useState(false);

  // Right 50%: Email Body (upload file or write directly)
  const [campaignName, setCampaignName] = useState('');
  const [subject, setSubject] = useState(
    'Quick announcement for {{name|there}}'
  );
  const [bodyText, setBodyText] = useState(
    'Hi {{name|there}},\n\nWe wanted to share an important update with you.\n\nBest regards,\nThe Team'
  );
  const [bodyHtml, setBodyHtml] = useState('');
  const [bodySourceType, setBodySourceType] = useState<BodySourceType>('editor');
  const [uploadedBodyFilename, setUploadedBodyFilename] = useState<string | null>(null);
  const [editTab, setEditTab] = useState<'text' | 'html' | 'preview'>('text');
  const [parsingBody, setParsingBody] = useState(false);

  // AI & Sender configuration
  const [aiMode, setAiMode] = useState<AIMode>(aiConfig?.mode ?? 'none');
  const [protectedTokensRaw, setProtectedTokensRaw] = useState('');
  const [useAllSenders, setUseAllSenders] = useState(true);
  const [selectedSenderIds, setSelectedSenderIds] = useState<number[]>([]);
  const [includeUnsubscribe, setIncludeUnsubscribe] = useState(true);

  // Preview & Test Send
  const [previews, setPreviews] = useState<PreviewOutputItem[]>([]);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [testEmail, setTestEmail] = useState('');
  const [testSenderId, setTestSenderId] = useState<number>(senders[0]?.id ?? 0);
  const [sendingTest, setSendingTest] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const activeList = useMemo(
    () => lists.find((l) => l.id === selectedListId) ?? null,
    [lists, selectedListId]
  );

  const availableVariables = useMemo(() => {
    const base = ['name', 'email'];
    if (activeList) {
      for (const col of activeList.columns) {
        if (!base.includes(col)) base.push(col);
      }
    }
    return base;
  }, [activeList]);

  const protectedTokens = useMemo(
    () =>
      protectedTokensRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    [protectedTokensRaw]
  );

  const handleQuickListImport = async () => {
    if (!quickListFile && !quickRawText.trim()) {
      onToast('Select an Excel/CSV/TXT file or paste email addresses.', 'error');
      return;
    }
    setImportingList(true);
    try {
      const fd = new FormData();
      if (quickListFile) {
        fd.append('file', quickListFile);
      } else {
        fd.append('rawText', quickRawText);
        fd.append('filename', 'quick-list.txt');
      }
      if (quickListName.trim()) {
        fd.append('listName', quickListName.trim());
      }
      const res = await api.importList(fd);
      await onRefresh();
      setSelectedListId(res.list.id);
      setListMode('existing');
      setQuickListFile(null);
      setQuickRawText('');
      setQuickListName('');
      onToast(`List "${res.list.name}" imported (${res.list.validCount} valid emails).`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'List import failed', 'error');
    } finally {
      setImportingList(false);
    }
  };

  const handleUploadBodyFile = async (file: File) => {
    setParsingBody(true);
    try {
      const parsed = await api.parseBodyFile(file);
      if (parsed.suggestedSubject) {
        setSubject(parsed.suggestedSubject);
      }
      setBodyText(parsed.bodyText);
      setBodyHtml(parsed.bodyHtml);
      setBodySourceType(parsed.sourceType);
      setUploadedBodyFilename(parsed.sourceFilename);
      if (parsed.sourceType === 'html' || parsed.sourceType === 'docx') {
        setEditTab('preview');
      } else {
        setEditTab('text');
      }
      onToast(`Loaded email body from "${parsed.sourceFilename}" (${parsed.sourceType.toUpperCase()}).`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to parse body file', 'error');
    } finally {
      setParsingBody(false);
    }
  };

  const handleLoadTemplate = (tplId: number) => {
    const tpl = templates.find((t) => t.id === tplId);
    if (!tpl) return;
    setSubject(tpl.subject);
    setBodyText(tpl.bodyText);
    setBodyHtml(tpl.bodyHtml);
    setBodySourceType(tpl.sourceType);
    setUploadedBodyFilename(tpl.sourceFilename);
    onToast(`Loaded template "${tpl.name}".`);
  };

  const handleSaveTemplate = async () => {
    const name = prompt('Template name:', campaignName || subject.slice(0, 35) || 'Promo Template');
    if (!name) return;
    try {
      await api.createTemplate({
        name,
        subject,
        bodyHtml,
        bodyText,
        sourceType: bodySourceType,
        sourceFilename: uploadedBodyFilename,
      });
      await onRefresh();
      onToast(`Saved template "${name}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Save template failed', 'error');
    }
  };

  const insertToken = (snippet: string) => {
    setBodyText((prev) => `${prev}${prev.endsWith(' ') || prev === '' ? '' : ' '}${snippet}`);
  };

  const handleGeneratePreviews = async () => {
    setLoadingPreview(true);
    try {
      const sampleVars: Record<string, string> = { name: 'Alex', company: 'Acme Studio' };
      for (const v of availableVariables) {
        if (!sampleVars[v]) sampleVars[v] = `[${v}]`;
      }
      const res = await api.previewAI({
        subjectTemplate: subject,
        bodyHtmlTemplate: bodyHtml,
        bodyTextTemplate: bodyText,
        aiMode,
        protectedTokens,
        sampleVariables: sampleVars,
        includeUnsubscribe,
        count: 2,
      });
      setPreviews(res.previews);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Preview failed', 'error');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleSendTest = async () => {
    const senderToUse = testSenderId || senders.find((s) => s.enabled)?.id || senders[0]?.id;
    if (!senderToUse) {
      onToast('Add at least one sender account in Sender Control Panel first.', 'error');
      return;
    }
    if (!testEmail.trim()) {
      onToast('Enter a destination email for the test send.', 'error');
      return;
    }
    setSendingTest(true);
    try {
      const res = await api.sendTestEmail({
        senderId: senderToUse,
        testEmail: testEmail.trim(),
        subjectTemplate: subject,
        bodyHtmlTemplate: bodyHtml,
        bodyTextTemplate: bodyText,
        aiMode,
        protectedTokens,
        sampleVariables: { name: 'Test User', company: 'Demo Co' },
        includeUnsubscribe,
      });
      onToast(res.message);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Test send failed', 'error');
    } finally {
      setSendingTest(false);
    }
  };

  const handleCreateCampaign = async (startImmediately: boolean) => {
    if (!selectedListId) {
      onToast('Please select or upload a recipient email list first.', 'error');
      return;
    }
    if (!subject.trim()) {
      onToast('Please enter an email subject.', 'error');
      return;
    }
    if (!bodyText.trim() && !bodyHtml.trim()) {
      onToast('Please write or upload an email body.', 'error');
      return;
    }
    if (startImmediately && senders.filter((s) => s.enabled).length === 0) {
      onToast('No enabled senders found. Add or enable a sender in Senders tab first.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const name =
        campaignName.trim() ||
        `${activeList?.name ?? 'Campaign'} (${new Date().toLocaleDateString()})`;

      await api.createCampaign({
        name,
        listId: selectedListId,
        subjectTemplate: subject,
        bodyHtmlTemplate: editTab === 'text' && bodySourceType === 'editor' ? '' : bodyHtml,
        bodyTextTemplate: bodyText,
        bodySourceType,
        aiMode,
        protectedTokens,
        senderIds: useAllSenders ? [] : selectedSenderIds,
        includeUnsubscribe,
        startImmediately,
      });
      await onRefresh();
      onToast(
        startImmediately
          ? `Campaign "${name}" launched!`
          : `Campaign "${name}" saved as draft.`
      );
      onCampaignCreated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create campaign', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
              50-50 Campaign Composer
            </h1>
            <p className="mt-0.5 text-sm text-slate-600">
              Left side: upload or pick your <strong>Email List</strong> (Excel/CSV/TXT).
              Right side: write or upload your <strong>Email Body</strong> (.docx, .html,
              .md, .txt).
            </p>
          </div>
          <input
            type="text"
            placeholder="Campaign Name (optional)"
            value={campaignName}
            onChange={(e) => setCampaignName(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium focus:border-indigo-500 focus:outline-none sm:w-64"
          />
        </div>
      </div>

      {/* 50-50 Split Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* LEFT 50%: EMAIL LIST */}
        <section className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <FileSpreadsheet className="h-5 w-5 text-indigo-600" />
              1. Email List (50%)
            </h2>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setListMode('existing')}
                className={`rounded-md px-2.5 py-1 ${
                  listMode === 'existing' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Saved ({lists.length})
              </button>
              <button
                type="button"
                onClick={() => setListMode('upload')}
                className={`rounded-md px-2.5 py-1 ${
                  listMode === 'upload' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                Upload Excel / CSV
              </button>
            </div>
          </div>

          {listMode === 'existing' ? (
            <div className="mt-4 space-y-3">
              {lists.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
                  No saved lists yet. Switch to <strong>Upload Excel / CSV</strong> to add
                  one right here!
                </div>
              ) : (
                <>
                  <label className="block text-xs font-semibold text-slate-700">
                    Choose Recipient List
                  </label>
                  <select
                    value={selectedListId}
                    onChange={(e) => setSelectedListId(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium focus:border-indigo-500 focus:outline-none"
                  >
                    <option value={0}>-- Select a list --</option>
                    {lists.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name} ({l.validCount} valid / {l.totalCount} total)
                      </option>
                    ))}
                  </select>

                  {activeList && (
                    <div className="rounded-xl bg-slate-50 p-3.5 text-xs text-slate-700">
                      <div className="flex items-center justify-between font-semibold">
                        <span>Source: {activeList.sourceFilename}</span>
                        <span className="text-emerald-700">
                          {activeList.validCount} valid emails
                        </span>
                      </div>
                      <div className="mt-2">
                        <span className="text-slate-500">Available columns (click to insert):</span>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {availableVariables.map((v) => (
                            <button
                              key={v}
                              type="button"
                              onClick={() => insertToken(`{{${v}}}`)}
                              className="rounded-lg border border-indigo-200 bg-white px-2 py-1 font-mono text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50"
                            >
                              + {`{{${v}}}`}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              <input
                type="text"
                placeholder="List Name (e.g. Q4 Promo Leads)"
                value={quickListName}
                onChange={(e) => setQuickListName(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
              <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-4 text-center hover:border-indigo-400">
                <Upload className="h-6 w-6 text-indigo-600" />
                <span className="mt-1.5 text-sm font-semibold text-slate-800">
                  {quickListFile
                    ? quickListFile.name
                    : 'Upload Excel (.xlsx, .xls), CSV, or TXT'}
                </span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv,.tsv,.txt,.ods"
                  className="hidden"
                  onChange={(e) => setQuickListFile(e.target.files?.[0] ?? null)}
                />
              </label>
              {!quickListFile && (
                <textarea
                  rows={3}
                  placeholder={'Or paste emails directly (one per line or CSV):\nname,email\nAlex,alex@example.com'}
                  value={quickRawText}
                  onChange={(e) => setQuickRawText(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 p-2.5 font-mono text-xs focus:border-indigo-500 focus:outline-none"
                />
              )}
              <button
                type="button"
                disabled={importingList}
                onClick={handleQuickListImport}
                className="min-h-[40px] w-full rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {importingList ? 'Importing List...' : 'Import & Select This List'}
              </button>
            </div>
          )}
        </section>

        {/* RIGHT 50%: EMAIL BODY (UPLOAD OR WRITE) */}
        <section className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <FileText className="h-5 w-5 text-indigo-600" />
              2. Email Body (50%)
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              {templates.length > 0 && (
                <select
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) handleLoadTemplate(Number(e.target.value));
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700"
                >
                  <option value="">Load Saved Template...</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={handleSaveTemplate}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Save className="h-3.5 w-3.5" /> Save Template
              </button>
            </div>
          </div>

          <div className="mt-3 space-y-3">
            {/* Upload Email Body File Button */}
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/50 px-3.5 py-2.5 text-xs transition hover:bg-indigo-50">
              <div className="flex items-center gap-2.5">
                <Upload className="h-4 w-4 shrink-0 text-indigo-600" />
                <div>
                  <span className="font-semibold text-indigo-950">
                    {parsingBody
                      ? 'Parsing file...'
                      : uploadedBodyFilename
                        ? `Loaded: ${uploadedBodyFilename}`
                        : 'Upload Email Body File (.docx, .html, .md, .txt)'}
                  </span>
                  <span className="block text-[11px] text-indigo-700">
                    Or write & edit directly below
                  </span>
                </div>
              </div>
              <span className="rounded-lg bg-white px-2.5 py-1 font-semibold text-indigo-700 shadow-sm">
                Choose File
              </span>
              <input
                type="file"
                accept=".docx,.html,.htm,.md,.markdown,.txt"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleUploadBodyFile(file);
                }}
              />
            </label>

            {/* Subject */}
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Subject Line
              </label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g. {Quick announcement|Special update} for {{name|there}}"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            {/* Editor Mode Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setEditTab('text')}
                  className={`rounded-md px-2.5 py-1 ${
                    editTab === 'text' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Plain / Text
                </button>
                <button
                  type="button"
                  onClick={() => setEditTab('html')}
                  className={`rounded-md px-2.5 py-1 ${
                    editTab === 'html' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  HTML Source
                </button>
                <button
                  type="button"
                  onClick={() => setEditTab('preview')}
                  className={`rounded-md px-2.5 py-1 ${
                    editTab === 'preview' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Visual Preview
                </button>
              </div>
              <button
                type="button"
                onClick={() => insertToken('{Hi|Hello|Hey}')}
                className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                + Spintax {'{Hi|Hello}'}
              </button>
            </div>

            {editTab === 'text' && (
              <textarea
                rows={7}
                value={bodyText}
                onChange={(e) => {
                  setBodyText(e.target.value);
                  if (bodySourceType === 'editor') setBodyHtml('');
                }}
                placeholder="Write your announcement or promo email here..."
                className="w-full rounded-xl border border-slate-300 p-3 text-sm leading-relaxed focus:border-indigo-500 focus:outline-none"
              />
            )}

            {editTab === 'html' && (
              <textarea
                rows={7}
                value={bodyHtml}
                onChange={(e) => {
                  setBodyHtml(e.target.value);
                  setBodySourceType('html');
                }}
                placeholder="<p>Hi {{name}},</p><p>Your HTML body...</p>"
                className="w-full rounded-xl border border-slate-300 p-3 font-mono text-xs focus:border-indigo-500 focus:outline-none"
              />
            )}

            {editTab === 'preview' && (
              <div className="min-h-[170px] max-h-64 overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-800">
                {bodyHtml ? (
                  <div dangerouslySetInnerHTML={{ __html: bodyHtml }} />
                ) : (
                  <div className="whitespace-pre-wrap">{bodyText}</div>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Pluggable AI, Senders & Launch Controls */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
          <Sparkles className="h-5 w-5 text-indigo-600" />
          3. Senders, Pluggable AI Rewriter & Launch
        </h2>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          {/* AI Rewriter Mode */}
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Pluggable AI / Variation Mode
            </label>
            <select
              value={aiMode}
              onChange={(e) => setAiMode(e.target.value as AIMode)}
              className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium focus:border-indigo-500 focus:outline-none"
            >
              <option value="none">Off — Exact Base Template (No AI)</option>
              <option value="spintax">Built-in Spintax (Free, Offline)</option>
              <option value="ollama">Local AI — Ollama (Free Local)</option>
              <option value="openai_compatible">
                Cloud / Custom OpenAI-Compatible AI
              </option>
            </select>
            <p className="mt-1 text-[11px] text-slate-500">
              AI is 100% optional. Spintax & templates work immediately without any model.
            </p>
          </div>

          {/* Protected Tokens */}
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Protected Words / Promo Codes (comma-separated)
            </label>
            <input
              type="text"
              placeholder="e.g. SAVE25, Jan 31, MyBrand"
              value={protectedTokensRaw}
              onChange={(e) => setProtectedTokensRaw(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Links (https://...) are auto-protected so AI never alters your URLs.
            </p>
          </div>

          {/* Sender Pool Selection */}
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Sender Accounts ({senders.filter((s) => s.enabled).length} enabled)
            </label>
            <div className="mt-1.5 space-y-1.5">
              <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={useAllSenders}
                  onChange={(e) => setUseAllSenders(e.target.checked)}
                  className="h-4 w-4 rounded text-indigo-600"
                />
                Auto-rotate across all enabled senders
              </label>
              {!useAllSenders && (
                <div className="max-h-24 space-y-1 overflow-auto rounded-xl border border-slate-200 p-2">
                  {senders.map((s) => (
                    <label key={s.id} className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={selectedSenderIds.includes(s.id)}
                        onChange={(e) => {
                          setSelectedSenderIds((prev) =>
                            e.target.checked
                              ? [...prev, s.id]
                              : prev.filter((id) => id !== s.id)
                          );
                        }}
                      />
                      <span className="truncate">
                        {s.name} ({s.email})
                      </span>
                    </label>
                  ))}
                </div>
              )}
              <label className="flex items-center gap-2 pt-1 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={includeUnsubscribe}
                  onChange={(e) => setIncludeUnsubscribe(e.target.checked)}
                  className="h-4 w-4 rounded text-indigo-600"
                />
                Include Unsubscribe / Opt-out footer (recommended)
              </label>
            </div>
          </div>
        </div>

        {/* Preview & Send Test Row */}
        <div className="mt-4 flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loadingPreview}
              onClick={handleGeneratePreviews}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              <Wand2 className="h-4 w-4 text-indigo-600" />
              {loadingPreview ? 'Generating...' : 'Preview 2 Email Variations'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={testSenderId}
              onChange={(e) => setTestSenderId(Number(e.target.value))}
              className="rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs"
            >
              <option value={0}>Select sender...</option>
              {senders.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.email}
                </option>
              ))}
            </select>
            <input
              type="email"
              placeholder="Send 1 test to email..."
              value={testEmail}
              onChange={(e) => setTestEmail(e.target.value)}
              className="w-48 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="button"
              disabled={sendingTest}
              onClick={handleSendTest}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5" />
              {sendingTest ? 'Sending...' : 'Send Test'}
            </button>
          </div>
        </div>

        {/* Sample Variation Cards */}
        {previews.length > 0 && (
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            {previews.map((p, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-indigo-200 bg-indigo-50/30 p-3.5 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-indigo-900">
                    Variation #{idx + 1}
                  </span>
                  <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                    {p.providerLabel}
                  </span>
                </div>
                {p.note && (
                  <p className="mt-1 text-[11px] text-amber-700">Note: {p.note}</p>
                )}
                <div className="mt-2 font-semibold text-slate-900">
                  Subject: {p.subject}
                </div>
                <div className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-2.5 text-slate-700">
                  {p.bodyText}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Submit Actions */}
        <div className="mt-5 flex flex-col-reverse gap-2.5 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={submitting}
            onClick={() => handleCreateCampaign(false)}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"
          >
            <Eye className="h-4 w-4" /> Save as Draft
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => handleCreateCampaign(true)}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60"
          >
            <Play className="h-4 w-4" />
            {submitting ? 'Creating Campaign...' : 'Launch Campaign Now'}
          </button>
        </div>
      </div>
    </div>
  );
};
