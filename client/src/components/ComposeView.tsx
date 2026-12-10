import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  Eye,
  FileSpreadsheet,
  FileText,
  Layers,
  Mail,
  Paperclip,
  Play,
  Plus,
  Save,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { lintCampaignContent, validateCampaignVariant } from '../../../shared/contentLint';
import type {
  AIConfigDTO,
  AIMode,
  AttachmentRef,
  BodySourceType,
  CampaignDTO,
  CampaignVariant,
  RecipientListSummary,
  SenderDTO,
  SenderPresetInfo,
  TemplateDTO,
} from '../../../shared/types';
import type { ComposerSeed } from '../App';
import { api, PreviewOutputItem } from '../api';
import { HtmlEmailPreview } from './HtmlEmailPreview';
import { SenderFormModal } from './SenderFormModal';

const DEFAULT_SUBJECT = 'Quick announcement for {{name|there}}';
const DEFAULT_BODY_TEXT =
  'Hi {{name|there}},\n\nWe wanted to share an important update with you.\n\nBest regards,\nThe Team';

function stripHtmlToText(html: string): string {
  return html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface ComposeViewProps {
  lists: RecipientListSummary[];
  senders: SenderDTO[];
  presets: SenderPresetInfo[];
  templates: TemplateDTO[];
  aiConfig: AIConfigDTO | null;
  seed?: ComposerSeed;
  onClearSeed?: () => void;
  onRefresh: () => Promise<void>;
  onCampaignCreated: () => void;
  onGoSenders: () => void;
  onGoSettings?: () => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

type FromSelectionMode = 'all' | 'single' | 'multi';

export const ComposeView: React.FC<ComposeViewProps> = ({
  lists,
  senders,
  presets,
  templates,
  aiConfig,
  seed = null,
  onClearSeed,
  onRefresh,
  onCampaignCreated,
  onGoSenders,
  onGoSettings,
  onToast,
}) => {
  const enabledSenders = useMemo(() => senders.filter((s) => s.enabled), [senders]);

  // FROM selector state (always clearly visible at top of Campaign layout)
  const [fromMode, setFromMode] = useState<FromSelectionMode>(
    senders.length === 1 ? 'single' : 'all'
  );
  const [singleSenderId, setSingleSenderId] = useState<number>(
    enabledSenders[0]?.id ?? senders[0]?.id ?? 0
  );
  const [multiSenderIds, setMultiSenderIds] = useState<number[]>([]);
  const [quickAddSenderOpen, setQuickAddSenderOpen] = useState(false);

  // TO (Left 50%): List selection or quick upload
  const [listMode, setListMode] = useState<'existing' | 'upload'>(
    lists.length > 0 ? 'existing' : 'upload'
  );
  const [selectedListId, setSelectedListId] = useState<number>(lists[0]?.id ?? 0);
  const [quickListName, setQuickListName] = useState('');
  const [quickListFile, setQuickListFile] = useState<File | null>(null);
  const [quickRawText, setQuickRawText] = useState('');
  const [importingList, setImportingList] = useState(false);

  // BODY (Right 50%): Email Subject & Body (upload file or write directly)
  const [campaignName, setCampaignName] = useState('');
  const [subject, setSubject] = useState(DEFAULT_SUBJECT);
  const [bodyText, setBodyText] = useState(DEFAULT_BODY_TEXT);
  const [bodyHtml, setBodyHtml] = useState('');
  const [textManuallyEdited, setTextManuallyEdited] = useState(false);
  const [bodySourceType, setBodySourceType] = useState<BodySourceType>('editor');
  const [uploadedBodyFilename, setUploadedBodyFilename] = useState<string | null>(null);
  const [editTab, setEditTab] = useState<'text' | 'html' | 'preview'>('text');
  const [parsingBody, setParsingBody] = useState(false);
  const [attachments, setAttachments] = useState<AttachmentRef[]>([]);
  const [uploadingAttachments, setUploadingAttachments] = useState(false);

  // Optional Delivery Variety & Settings
  const [showOptions, setShowOptions] = useState(false);
  const [aiMode, setAiMode] = useState<AIMode>('none');
  const [protectedTokensRaw, setProtectedTokensRaw] = useState('');
  const [includeUnsubscribe, setIncludeUnsubscribe] = useState(true);
  const [dedupeDays, setDedupeDays] = useState(0);
  const [scheduledAtInput, setScheduledAtInput] = useState('');
  const [sendWindowStart, setSendWindowStart] = useState('');
  const [sendWindowEnd, setSendWindowEnd] = useState('');

  // Pre-Generated Email Versions (Variant Pool)
  const [variants, setVariants] = useState<CampaignVariant[]>([]);
  const [variantCount, setVariantCount] = useState(5);
  const [generatingVariants, setGeneratingVariants] = useState(false);
  const [variantProgress, setVariantProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [variantElapsedSec, setVariantElapsedSec] = useState(0);
  const [variantError, setVariantError] = useState<string | null>(null);
  const [editingVariantId, setEditingVariantId] = useState<string | null>(null);
  const [variantViewModes, setVariantViewModes] = useState<
    Record<string, 'preview' | 'html' | 'text'>
  >({});
  const [expandedVariantIds, setExpandedVariantIds] = useState<Record<string, boolean>>({});
  const variantAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      variantAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!generatingVariants) {
      setVariantElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    const id = setInterval(() => {
      setVariantElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, [generatingVariants]);

  // Preview & Test Send
  const [previews, setPreviews] = useState<PreviewOutputItem[]>([]);
  const [samplePreviewMode, setSamplePreviewMode] = useState<'preview' | 'text'>('preview');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [testEmail, setTestEmail] = useState('');
  const [sendingTest, setSendingTest] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const editingCampaign: CampaignDTO | null =
    seed?.mode === 'edit' ? seed.campaign : null;
  const isPausedEdit = editingCampaign?.status === 'paused';

  const appliedSeedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!seed) {
      appliedSeedKeyRef.current = null;
      return;
    }
    const key = `${seed.mode}:${seed.campaign.id}`;
    if (appliedSeedKeyRef.current === key) return;
    appliedSeedKeyRef.current = key;

    const c = seed.campaign;
    setCampaignName(seed.mode === 'clone' ? `${c.name} (Copy)` : c.name);
    setSelectedListId(c.listId);
    setListMode('existing');
    setSubject(c.subjectTemplate);
    setBodyText(c.bodyTextTemplate);
    setBodyHtml(c.bodyHtmlTemplate);
    setTextManuallyEdited(false);
    setBodySourceType(c.bodySourceType);
    setUploadedBodyFilename(null);
    setEditTab(
      !c.bodyTextTemplate && c.bodyHtmlTemplate
        ? 'html'
        : c.bodyHtmlTemplate && (c.bodySourceType === 'html' || c.bodySourceType === 'docx')
          ? 'preview'
          : 'text'
    );
    setAttachments(c.attachments ?? []);
    setAiMode(c.aiMode);
    setProtectedTokensRaw((c.protectedTokens ?? []).join(', '));
    setVariants(c.variants ?? []);
    setVariantViewModes({});
    setExpandedVariantIds({});
    setEditingVariantId(null);
    setIncludeUnsubscribe(c.includeUnsubscribe);
    setDedupeDays(c.dedupeDays ?? 0);
    setSendWindowStart(c.sendWindowStart ?? '');
    setSendWindowEnd(c.sendWindowEnd ?? '');
    if (c.scheduledAt) {
      const d = new Date(c.scheduledAt);
      if (!Number.isNaN(d.getTime())) {
        const pad = (n: number) => String(n).padStart(2, '0');
        setScheduledAtInput(
          `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
        );
      } else {
        setScheduledAtInput('');
      }
    } else {
      setScheduledAtInput('');
    }
    setPreviews([]);

    if (c.senderIds.length === 0) {
      setFromMode('all');
      setMultiSenderIds([]);
    } else if (c.senderIds.length === 1) {
      setFromMode('single');
      setSingleSenderId(c.senderIds[0]);
      setMultiSenderIds([]);
    } else {
      setFromMode('multi');
      setMultiSenderIds(c.senderIds);
    }
  }, [seed]);

  const handleResetCompose = () => {
    onClearSeed?.();
    setCampaignName('');
    setSubject(DEFAULT_SUBJECT);
    setBodyText(DEFAULT_BODY_TEXT);
    setBodyHtml('');
    setTextManuallyEdited(false);
    setBodySourceType('editor');
    setUploadedBodyFilename(null);
    setEditTab('text');
    setAttachments([]);
    setProtectedTokensRaw('');
    setVariants([]);
    setVariantViewModes({});
    setExpandedVariantIds({});
    setAiMode('none');
    setEditingVariantId(null);
    setDedupeDays(0);
    setScheduledAtInput('');
    setSendWindowStart('');
    setSendWindowEnd('');
    setPreviews([]);
  };

  useEffect(() => {
    if (singleSenderId === 0 && senders.length > 0) {
      setSingleSenderId(enabledSenders[0]?.id ?? senders[0].id);
    }
  }, [senders, enabledSenders, singleSenderId]);

  useEffect(() => {
    if (selectedListId === 0 && lists.length > 0) {
      setSelectedListId(lists[0].id);
    }
  }, [lists, selectedListId]);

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

  const lintWarnings = useMemo(
    () =>
      lintCampaignContent({
        subject,
        bodyText,
        bodyHtml,
        availableColumns: activeList?.columns ?? [],
        includeUnsubscribe,
        attachments,
      }),
    [subject, bodyText, bodyHtml, activeList, includeUnsubscribe, attachments]
  );

  const isFutureSchedule = useMemo(() => {
    if (!scheduledAtInput) return false;
    const ms = Date.parse(scheduledAtInput);
    return Number.isFinite(ms) && ms > Date.now();
  }, [scheduledAtInput]);

  const resolvedSenderIds = useMemo(() => {
    if (fromMode === 'single') {
      return singleSenderId ? [singleSenderId] : [];
    }
    if (fromMode === 'multi') {
      return multiSenderIds;
    }
    return []; // empty array = auto-rotate across all enabled senders
  }, [fromMode, singleSenderId, multiSenderIds]);

  const effectiveTestSenderId = useMemo(() => {
    if (fromMode === 'single' && singleSenderId) return singleSenderId;
    if (fromMode === 'multi' && multiSenderIds.length > 0) return multiSenderIds[0];
    return enabledSenders[0]?.id ?? senders[0]?.id ?? 0;
  }, [fromMode, singleSenderId, multiSenderIds, enabledSenders, senders]);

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
      setTextManuallyEdited(false);
      setBodySourceType(parsed.sourceType);
      setUploadedBodyFilename(parsed.sourceFilename);
      setEditTab(parsed.sourceType === 'html' || parsed.sourceType === 'docx' ? 'preview' : 'text');
      onToast(`Loaded email body from "${parsed.sourceFilename}".`);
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
    setTextManuallyEdited(false);
    setBodySourceType(tpl.sourceType);
    setUploadedBodyFilename(tpl.sourceFilename);
    setEditTab(
      tpl.bodyHtml.trim() && (tpl.sourceType === 'html' || tpl.sourceType === 'docx')
        ? 'preview'
        : 'text'
    );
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

  const handleUploadAttachments = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingAttachments(true);
    try {
      const list = Array.from(files);
      const res = await api.uploadAttachments(list);
      setAttachments((prev) => [...prev, ...res.attachments]);
      onToast(
        `Attached ${res.attachments.length} file${res.attachments.length === 1 ? '' : 's'}.`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Attachment upload failed', 'error');
    } finally {
      setUploadingAttachments(false);
    }
  };

  const handleRemoveAttachment = async (item: AttachmentRef) => {
    setAttachments((prev) => prev.filter((a) => a.id !== item.id));
    try {
      await api.deleteAttachment(item.storedName);
    } catch {
      // Ignore cleanup errors
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const totalAttachmentBytes = useMemo(
    () => attachments.reduce((sum, a) => sum + a.size, 0),
    [attachments]
  );

  // Live re-validation of every variant against current base {{variables}} and protected tokens
  const validatedVariants = useMemo(
    () =>
      variants.map((v) => ({
        ...v,
        validationWarnings: validateCampaignVariant({
          variantSubject: v.subject,
          variantBodyText: v.bodyText,
          variantBodyHtml: v.bodyHtml,
          baseSubject: subject,
          baseBodyText: bodyText,
          baseBodyHtml: bodyHtml,
          protectedTokens,
          availableColumns: activeList?.columns ?? [],
        }),
      })),
    [variants, subject, bodyText, bodyHtml, protectedTokens, activeList]
  );

  const approvedVariants = useMemo(
    () => validatedVariants.filter((v) => v.approved),
    [validatedVariants]
  );

  const hasHtmlCampaign = useMemo(
    () =>
      bodyHtml.trim().length > 0 &&
      (bodySourceType === 'html' ||
        bodySourceType === 'docx' ||
        bodySourceType === 'md' ||
        editTab !== 'text'),
    [bodyHtml, bodySourceType, editTab]
  );

  const handleGenerateVariantPool = async () => {
    if (!subject.trim() || (!bodyText.trim() && !bodyHtml.trim())) {
      onToast('Write or upload a Subject and Email Body first.', 'error');
      return;
    }
    const htmlTemplateForAi = hasHtmlCampaign ? bodyHtml : '';
    const hasConfiguredAi =
      aiConfig?.mode === 'ollama' || aiConfig?.mode === 'openai_compatible';
    const hasSpintax = /\{[^{}]*\|[^{}]*\}/.test(
      `${subject}\n${bodyText}\n${htmlTemplateForAi}`
    );
    const autoGeneratorMode = hasConfiguredAi
      ? undefined
      : hasSpintax
        ? ('spintax' as const)
        : undefined;

    variantAbortRef.current?.abort();
    const controller = new AbortController();
    variantAbortRef.current = controller;
    setGeneratingVariants(true);
    setVariantError(null);
    setVariantProgress({ current: 0, total: variantCount });
    setAiMode('variant_pool');

    try {
      const res = await api.generateVariantsStream(
        {
          subjectTemplate: subject,
          bodyHtmlTemplate: htmlTemplateForAi,
          bodyTextTemplate: bodyText,
          protectedTokens,
          listId: selectedListId || undefined,
          generatorMode: autoGeneratorMode,
          count: variantCount,
        },
        {
          signal: controller.signal,
          onVariant: (variant, current, total) => {
            setVariants((prev) => [...prev, variant]);
            setVariantProgress({ current, total });
          },
        }
      );

      if (res.stoppedEarly) {
        if (res.variants.length > 0) {
          onToast(`Stopped — kept ${res.variants.length} generated version(s).`);
        }
        return;
      }
      if (res.variants.length === 0) {
        const msg = 'No distinct new versions could be generated from this message.';
        setVariantError(msg);
        onToast(msg, 'error');
        return;
      }
      const validCount = res.variants.filter((v) => v.validationWarnings.length === 0).length;
      onToast(
        `Created ${res.variants.length} version${res.variants.length === 1 ? '' : 's'} (${validCount} ready to send).`
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Could not generate email versions';
      setVariantError(msg);
      onToast(msg, 'error');
    } finally {
      variantAbortRef.current = null;
      setGeneratingVariants(false);
      setVariantProgress(null);
    }
  };

  const handleAddManualVariant = () => {
    const manualHtml = hasHtmlCampaign ? bodyHtml : '';
    const manualText = manualHtml ? stripHtmlToText(manualHtml) || bodyText : bodyText;
    const warnings = validateCampaignVariant({
      variantSubject: subject,
      variantBodyText: manualText,
      variantBodyHtml: manualHtml,
      baseSubject: subject,
      baseBodyText: bodyText,
      baseBodyHtml: manualHtml,
      protectedTokens,
      availableColumns: activeList?.columns ?? [],
    });
    const newItem: CampaignVariant = {
      id:
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `var-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      subject,
      bodyText: manualText,
      bodyHtml: manualHtml,
      approved: warnings.length === 0,
      source: 'manual',
      validationWarnings: warnings,
      createdAt: new Date().toISOString(),
    };
    setVariants((prev) => [...prev, newItem]);
    if (manualHtml) {
      setVariantViewModes((prev) => ({ ...prev, [newItem.id]: 'html' }));
    }
    setEditingVariantId(newItem.id);
    setAiMode('variant_pool');
  };

  const handleUpdateVariant = (
    id: string,
    patch: Partial<Pick<CampaignVariant, 'subject' | 'bodyText' | 'bodyHtml' | 'approved'>>
  ) => {
    setVariants((prev) =>
      prev.map((v) => {
        if (v.id !== id) return v;
        const next: CampaignVariant = { ...v, ...patch };
        if (patch.bodyHtml !== undefined) {
          next.bodyText = stripHtmlToText(patch.bodyHtml);
        }
        return next;
      })
    );
  };

  const handleApproveAllValid = () => {
    const validIds = new Set(
      validatedVariants
        .filter((v) => v.validationWarnings.length === 0)
        .map((v) => v.id)
    );
    setVariants((prev) =>
      prev.map((v) => ({
        ...v,
        approved: validIds.has(v.id) ? true : v.approved,
      }))
    );
    onToast(`Approved ${validIds.size} validated variant(s).`);
  };

  const insertToken = (snippet: string) => {
    if (editTab === 'html') {
      setBodyHtml((prev) => {
        const next = `${prev}${prev.endsWith(' ') || prev === '' ? '' : ' '}${snippet}`;
        setBodySourceType('html');
        if (!textManuallyEdited) {
          setBodyText(stripHtmlToText(next));
        }
        return next;
      });
      return;
    }
    setTextManuallyEdited(true);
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
        bodyHtmlTemplate: hasHtmlCampaign ? bodyHtml : '',
        bodyTextTemplate: bodyText,
        aiMode,
        protectedTokens,
        variants: validatedVariants,
        sampleVariables: sampleVars,
        includeUnsubscribe,
        count: 2,
      });
      setPreviews(res.previews);
      setSamplePreviewMode(hasHtmlCampaign ? 'preview' : 'text');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Preview failed', 'error');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleSendTest = async () => {
    if (!effectiveTestSenderId) {
      onToast('Add at least one From email first.', 'error');
      return;
    }
    if (!testEmail.trim()) {
      onToast('Enter an email address to send the test to.', 'error');
      return;
    }
    setSendingTest(true);
    try {
      const res = await api.sendTestEmail({
        senderId: effectiveTestSenderId,
        testEmail: testEmail.trim(),
        subjectTemplate: subject,
        bodyHtmlTemplate: hasHtmlCampaign ? bodyHtml : '',
        bodyTextTemplate: bodyText,
        aiMode,
        protectedTokens,
        variants: validatedVariants,
        sampleVariables: { name: 'Test User', company: 'Demo Co' },
        includeUnsubscribe,
        attachments,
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
      onToast('Please choose or upload a To email list.', 'error');
      return;
    }
    if (!subject.trim()) {
      onToast('Please enter a Subject line.', 'error');
      return;
    }
    if (!bodyText.trim() && !bodyHtml.trim()) {
      onToast('Please write or upload an Email Body.', 'error');
      return;
    }
    if (fromMode === 'single' && !singleSenderId) {
      onToast('Select a From email address first.', 'error');
      return;
    }
    if (fromMode === 'multi' && multiSenderIds.length === 0) {
      onToast('Pick at least one From email address (or switch to All Active).', 'error');
      return;
    }
    if (startImmediately && enabledSenders.length === 0) {
      onToast('No active From email accounts. Add or enable one first.', 'error');
      return;
    }
    if (startImmediately && aiMode === 'variant_pool' && approvedVariants.length === 0) {
      onToast(
        'Approve at least 1 version under Multiple Versions before launching.',
        'error'
      );
      return;
    }

    setSubmitting(true);
    try {
      const name =
        campaignName.trim() ||
        `${activeList?.name ?? 'Campaign'} (${new Date().toLocaleDateString()})`;
      const htmlPayload = hasHtmlCampaign ? bodyHtml : '';

      const scheduledIso = scheduledAtInput
        ? new Date(scheduledAtInput).toISOString()
        : null;

      if (editingCampaign) {
        await api.updateCampaign(editingCampaign.id, {
          name,
          listId: isPausedEdit ? editingCampaign.listId : selectedListId,
          subjectTemplate: subject,
          bodyHtmlTemplate: htmlPayload,
          bodyTextTemplate: bodyText,
          bodySourceType,
          aiMode,
          protectedTokens,
          variants: validatedVariants,
          senderIds: resolvedSenderIds,
          attachments,
          includeUnsubscribe,
          dedupeDays,
          scheduledAt: scheduledIso,
          sendWindowStart: sendWindowStart || null,
          sendWindowEnd: sendWindowEnd || null,
          startImmediately,
        });
        await onRefresh();
        onToast(
          startImmediately
            ? isFutureSchedule
              ? `Updated and scheduled "${name}"!`
              : `Updated and resumed "${name}"!`
            : `Saved changes to "${name}".`
        );
      } else {
        await api.createCampaign({
          name,
          listId: selectedListId,
          subjectTemplate: subject,
          bodyHtmlTemplate: htmlPayload,
          bodyTextTemplate: bodyText,
          bodySourceType,
          aiMode,
          protectedTokens,
          variants: validatedVariants,
          senderIds: resolvedSenderIds,
          attachments,
          includeUnsubscribe,
          dedupeDays,
          scheduledAt: scheduledIso,
          sendWindowStart: sendWindowStart || null,
          sendWindowEnd: sendWindowEnd || null,
          startImmediately,
        });
        await onRefresh();
        onToast(
          startImmediately
            ? isFutureSchedule
              ? `Campaign "${name}" scheduled!`
              : `Campaign "${name}" started!`
            : `Campaign "${name}" saved as draft.`
        );
      }
      onCampaignCreated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save campaign', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Edit / Reuse Banner */}
      {seed && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-xs sm:text-sm">
          <div className="font-semibold text-indigo-950">
            {seed.mode === 'edit' ? (
              <>
                Editing {seed.campaign.status} campaign:{' '}
                <span className="underline">{seed.campaign.name}</span>
              </>
            ) : (
              <>
                Creating new campaign based on:{' '}
                <span className="underline">{seed.campaign.name}</span>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={handleResetCompose}
            className="rounded-lg border border-indigo-200 bg-white px-3 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            {seed.mode === 'edit' ? 'Cancel Edit' : 'Start Fresh'}
          </button>
        </div>
      )}

      {/* FROM + CAMPAIGN HEADER CARD (Solves "Where is From?") */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
              {editingCampaign ? 'Edit Email Campaign' : 'New Email Campaign'}
            </h1>
            <p className="text-xs text-slate-500 sm:text-sm">
              Pick who sends it (<strong>From</strong>), who receives it (<strong>To list</strong>), and your message.
            </p>
          </div>
          <input
            type="text"
            placeholder="Campaign Name (optional)"
            value={campaignName}
            onChange={(e) => setCampaignName(e.target.value)}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium focus:border-indigo-500 focus:outline-none sm:w-60"
          />
        </div>

        {/* PROMINENT FROM BAR */}
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-slate-700">
                <Mail className="h-4 w-4 text-indigo-600" />
                From:
              </span>

              <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setFromMode('all')}
                  className={`rounded-md px-2.5 py-1 transition ${
                    fromMode === 'all'
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Active ({enabledSenders.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFromMode('single')}
                  className={`rounded-md px-2.5 py-1 transition ${
                    fromMode === 'single'
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  One Email
                </button>
                <button
                  type="button"
                  onClick={() => setFromMode('multi')}
                  className={`rounded-md px-2.5 py-1 transition ${
                    fromMode === 'multi'
                      ? 'bg-white text-indigo-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Pick Multiple
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setQuickAddSenderOpen(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
              >
                <Plus className="h-3.5 w-3.5" /> Add From Email
              </button>
              {senders.length > 0 && (
                <button
                  type="button"
                  onClick={onGoSenders}
                  className="text-xs font-semibold text-slate-500 underline-offset-2 hover:text-slate-800 hover:underline"
                >
                  Manage All
                </button>
              )}
            </div>
          </div>

          {/* FROM Picker Content */}
          <div className="mt-3">
            {senders.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                <span className="flex items-center gap-1.5 font-medium">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                  No From email added yet. Add Gmail, Brevo, or SMTP to start sending.
                </span>
                <button
                  type="button"
                  onClick={() => setQuickAddSenderOpen(true)}
                  className="rounded-lg bg-amber-600 px-3 py-1 font-semibold text-white hover:bg-amber-700"
                >
                  + Connect Email Now
                </button>
              </div>
            ) : fromMode === 'all' ? (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {enabledSenders.length === 0 ? (
                  <span className="font-medium text-rose-700">
                    All sender accounts are paused — enable one in From Accounts.
                  </span>
                ) : (
                  <>
                    <span className="text-slate-600">Auto-rotating between:</span>
                    {enabledSenders.map((s) => (
                      <span
                        key={s.id}
                        className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-800"
                      >
                        {s.email}
                      </span>
                    ))}
                  </>
                )}
              </div>
            ) : fromMode === 'single' ? (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <select
                  value={singleSenderId}
                  onChange={(e) => setSingleSenderId(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium focus:border-indigo-500 focus:outline-none sm:max-w-md"
                >
                  <option value={0}>-- Choose From email --</option>
                  {senders.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} &lt;{s.email}&gt; {!s.enabled ? '(Paused)' : `(${s.sentToday}/${s.dailyLimit} today)`}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {senders.map((s) => {
                  const checked = multiSenderIds.includes(s.id);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() =>
                        setMultiSenderIds((prev) =>
                          checked ? prev.filter((id) => id !== s.id) : [...prev, s.id]
                        )
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                        checked
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span>{checked ? '✓' : '+'}</span>
                      <span>{s.email}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 50-50 SPLIT: TO (EMAIL LIST) | EMAIL SUBJECT & BODY */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* LEFT 50%: TO (EMAIL LIST) */}
        <section className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Users className="h-5 w-5 text-indigo-600" />
              To: Email List
            </h2>
            {!isPausedEdit && (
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
            )}
          </div>

          {listMode === 'existing' ? (
            <div className="mt-4 space-y-3">
              {lists.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
                  No saved email lists yet. Switch to <strong>Upload Excel / CSV</strong> to
                  add your recipients right here.
                </div>
              ) : (
                <>
                  <select
                    value={selectedListId}
                    disabled={isPausedEdit}
                    onChange={(e) => setSelectedListId(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-medium focus:border-indigo-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-600"
                  >
                    <option value={0}>-- Select a recipient list --</option>
                    {lists.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name} ({l.validCount} valid / {l.totalCount} total)
                      </option>
                    ))}
                  </select>
                  {isPausedEdit && (
                    <p className="text-xs text-amber-700">
                      Recipient list is locked while paused so already-sent emails stay tracked ({editingCampaign?.sentCount} sent, {editingCampaign?.pendingCount} pending).
                    </p>
                  )}

                  {activeList && (
                    <div className="rounded-xl bg-slate-50 p-3.5 text-xs text-slate-700">
                      <div className="flex items-center justify-between font-semibold">
                        <span className="flex items-center gap-1.5">
                          <FileSpreadsheet className="h-3.5 w-3.5 text-indigo-600" />
                          {activeList.sourceFilename}
                        </span>
                        <span className="text-emerald-700">
                          {activeList.validCount} ready to send
                        </span>
                      </div>
                      <div className="mt-2.5">
                        <span className="text-slate-500">
                          Tap to insert column into email body:
                        </span>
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
                placeholder="List Name (e.g. Promo Leads)"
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
                  placeholder={'Or paste emails directly:\nname,email\nAlex,alex@example.com'}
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
                {importingList ? 'Importing List...' : 'Import & Use This List'}
              </button>
            </div>
          )}
        </section>

        {/* RIGHT 50%: EMAIL BODY (UPLOAD OR WRITE) */}
        <section className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <FileText className="h-5 w-5 text-indigo-600" />
              Message: Subject & Body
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
                <Save className="h-3.5 w-3.5" /> Save
              </button>
            </div>
          </div>

          <div className="mt-3 space-y-3">
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/50 px-3.5 py-2 text-xs transition hover:bg-indigo-50">
              <div className="flex items-center gap-2">
                <Upload className="h-4 w-4 shrink-0 text-indigo-600" />
                <span className="font-semibold text-indigo-950">
                  {parsingBody
                    ? 'Reading file...'
                    : uploadedBodyFilename
                      ? `Loaded: ${uploadedBodyFilename}`
                      : 'Upload Email Body (.docx, .html, .md, .txt)'}
                </span>
              </div>
              <span className="rounded-lg bg-white px-2.5 py-1 font-semibold text-indigo-700 shadow-sm">
                Upload
              </span>
              <input
                type="file"
                accept=".docx,.html,.htm,.md,.markdown,.txt"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleUploadBodyFile(file);
                }}
              />
            </label>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Subject Line
              </label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g. Quick update for {{name|there}}"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setEditTab('text')}
                  className={`rounded-md px-2.5 py-1 ${
                    editTab === 'text' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Text
                </button>
                <button
                  type="button"
                  onClick={() => setEditTab('html')}
                  className={`rounded-md px-2.5 py-1 ${
                    editTab === 'html' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  HTML
                </button>
                <button
                  type="button"
                  onClick={() => setEditTab('preview')}
                  className={`rounded-md px-2.5 py-1 ${
                    editTab === 'preview' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Preview
                </button>
              </div>
              <button
                type="button"
                onClick={() => insertToken('{Hi|Hello|Hey}')}
                className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                + Word Spin {'{Hi|Hello}'}
              </button>
            </div>

            {editTab === 'text' && (
              <textarea
                rows={7}
                value={bodyText}
                onChange={(e) => {
                  setBodyText(e.target.value);
                  setTextManuallyEdited(true);
                  if (bodySourceType === 'editor' || bodySourceType === 'txt') {
                    setBodyHtml('');
                  }
                }}
                placeholder="Write your promotional email or announcement here..."
                className="w-full rounded-xl border border-slate-300 p-3 text-sm leading-relaxed focus:border-indigo-500 focus:outline-none"
              />
            )}

            {editTab === 'html' && (
              <textarea
                rows={7}
                value={bodyHtml}
                onChange={(e) => {
                  const nextHtml = e.target.value;
                  setBodyHtml(nextHtml);
                  setBodySourceType(nextHtml.trim() ? 'html' : 'editor');
                  if (!textManuallyEdited) {
                    setBodyText(stripHtmlToText(nextHtml));
                  }
                }}
                placeholder="<p>Hi {{name}},</p>"
                className="w-full rounded-xl border border-slate-300 p-3 font-mono text-xs focus:border-indigo-500 focus:outline-none"
              />
            )}

            {editTab === 'preview' && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-2 text-sm text-slate-800">
                {bodyHtml.trim() ? (
                  <HtmlEmailPreview
                    html={bodyHtml}
                    title="Composer HTML Preview"
                    className="h-56 border-0"
                  />
                ) : (
                  <div className="min-h-[170px] max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-3">
                    {bodyText}
                  </div>
                )}
              </div>
            )}

            {/* Optional Multi-File Attachments */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <Paperclip className="h-3.5 w-3.5 text-indigo-600" />
                  <span>Attachments (Optional)</span>
                  {attachments.length > 0 && (
                    <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] text-indigo-800">
                      {attachments.length} file{attachments.length === 1 ? '' : 's'} ·{' '}
                      {formatBytes(totalAttachmentBytes)}
                    </span>
                  )}
                </div>

                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                  <Plus className="h-3.5 w-3.5 text-indigo-600" />
                  {uploadingAttachments ? 'Uploading...' : 'Add File(s)'}
                  <input
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadAttachments(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>

              {attachments.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {attachments.map((att) => (
                    <span
                      key={att.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800"
                    >
                      <span className="max-w-[180px] truncate font-medium">
                        {att.filename}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {formatBytes(att.size)}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleRemoveAttachment(att)}
                        title="Remove attachment"
                        className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {totalAttachmentBytes > 10 * 1024 * 1024 && (
                <p className="mt-2 text-[11px] text-amber-700">
                  Total size is over 10 MB—some SMTP providers reject large bulk attachments.
                </p>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* CLEAN VARIETY SELECTOR, MULTIPLE VERSIONS & LAUNCH BAR */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-600">Sending Style:</span>
            <div className="inline-flex flex-wrap rounded-xl bg-slate-100 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setAiMode('none')}
                className={`rounded-lg px-3 py-1.5 transition ${
                  aiMode === 'none'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Same Email
              </button>
              <button
                type="button"
                onClick={() => setAiMode('variant_pool')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                  aiMode === 'variant_pool'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                Multiple Versions
                {validatedVariants.length > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                      aiMode === 'variant_pool'
                        ? 'bg-white/20 text-white'
                        : 'bg-indigo-100 text-indigo-700'
                    }`}
                  >
                    {approvedVariants.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setAiMode('spintax')}
                className={`rounded-lg px-3 py-1.5 transition ${
                  aiMode === 'spintax'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Word Swaps
              </button>
              {(aiConfig?.mode === 'ollama' ||
                aiConfig?.mode === 'openai_compatible' ||
                aiMode === 'ollama' ||
                aiMode === 'openai_compatible') && (
                <button
                  type="button"
                  onClick={() =>
                    setAiMode(
                      aiConfig?.mode === 'ollama' || aiConfig?.mode === 'openai_compatible'
                        ? aiConfig.mode
                        : aiMode === 'ollama'
                          ? 'ollama'
                          : 'openai_compatible'
                    )
                  }
                  className={`rounded-lg px-3 py-1.5 transition ${
                    aiMode === 'ollama' || aiMode === 'openai_compatible'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Live AI
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowOptions((v) => !v)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Extra Options
              {showOptions ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              disabled={loadingPreview}
              onClick={handleGeneratePreviews}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Wand2 className="h-4 w-4 text-indigo-600" />
              {loadingPreview ? 'Previewing...' : 'Preview'}
            </button>
          </div>
        </div>

        {/* SIMPLIFIED MULTIPLE VERSIONS WORKBENCH */}
        {aiMode === 'variant_pool' && (
          <div className="mt-4 space-y-3 rounded-2xl border border-indigo-200 bg-indigo-50/35 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Email Versions (Sent Randomly)
                </h3>
                <p className="text-xs text-slate-600">
                  Check the versions you want to include. We&apos;ll pick one randomly for each
                  email.
                </p>
              </div>
              <span
                className={`rounded-full px-3 py-1 text-xs font-bold ${
                  approvedVariants.length > 0
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {validatedVariants.length === 0
                  ? '0 versions'
                  : approvedVariants.length > 0
                    ? `${approvedVariants.length} of ${validatedVariants.length} included`
                    : `0 of ${validatedVariants.length} included`}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-100 bg-white px-3 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Number of versions to generate"
                  value={variantCount}
                  disabled={generatingVariants}
                  onChange={(e) => setVariantCount(Number(e.target.value))}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 disabled:bg-slate-100"
                >
                  <option value={3}>3 versions</option>
                  <option value={5}>5 versions</option>
                  <option value={8}>8 versions</option>
                  <option value={10}>10 versions</option>
                </select>

                <button
                  type="button"
                  disabled={generatingVariants}
                  onClick={() => void handleGenerateVariantPool()}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 font-semibold text-white hover:bg-indigo-700 disabled:opacity-70"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {generatingVariants
                    ? `Creating ${variantProgress ? `${variantProgress.current}/${variantProgress.total}` : ''} (${variantElapsedSec}s)`
                    : 'Create with AI'}
                </button>

                {generatingVariants && (
                  <button
                    type="button"
                    onClick={() => variantAbortRef.current?.abort()}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    Stop
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleAddManualVariant}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Write Copy
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {validatedVariants.length > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={handleApproveAllValid}
                      className={`font-semibold hover:underline ${
                        approvedVariants.length === 0
                          ? 'rounded-lg bg-emerald-600 px-2.5 py-1 text-white no-underline hover:bg-emerald-700 hover:no-underline'
                          : 'text-emerald-700'
                      }`}
                    >
                      Include all
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setVariants([]);
                        setVariantError(null);
                        setEditingVariantId(null);
                      }}
                      className="font-semibold text-rose-600 hover:underline"
                    >
                      Clear all
                    </button>
                  </>
                ) : (
                  aiConfig?.mode !== 'ollama' &&
                  aiConfig?.mode !== 'openai_compatible' &&
                  onGoSettings && (
                    <button
                      type="button"
                      onClick={onGoSettings}
                      className="font-semibold text-indigo-700 hover:underline"
                    >
                      Connect Local / Free AI →
                    </button>
                  )
                )}
              </div>
            </div>

            {variantError && (
              <div className="flex items-start justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
                <span>
                  <strong>AI generation note:</strong> {variantError}
                </span>
                <button
                  type="button"
                  onClick={() => setVariantError(null)}
                  className="rounded p-0.5 text-rose-600 hover:bg-rose-100"
                  title="Dismiss"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {validatedVariants.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-4 text-center text-xs text-slate-500">
                {generatingVariants ? (
                  <span>
                    Generating Version 1 of {variantProgress?.total ?? variantCount}… each version
                    will appear here as soon as it&apos;s ready.
                  </span>
                ) : (
                  <span>
                    Click <strong>Create with AI</strong> to generate versions automatically, or{' '}
                    <strong>Write Copy</strong> to add your own wording.
                  </span>
                )}
              </div>
            ) : (
              <div className="max-h-[720px] space-y-2.5 overflow-y-auto pr-1">
                {validatedVariants.map((v, idx) => {
                  const hasWarnings = v.validationWarnings.length > 0;
                  const isEditingThis = editingVariantId === v.id;
                  const variantHasHtml = v.bodyHtml.trim().length > 0;
                  const activeViewMode: 'preview' | 'html' | 'text' = variantHasHtml
                    ? (variantViewModes[v.id] ?? (isEditingThis ? 'html' : 'preview'))
                    : isEditingThis && variantViewModes[v.id] === 'html'
                      ? 'html'
                      : 'text';
                  const isExpanded = Boolean(expandedVariantIds[v.id]);

                  return (
                    <div
                      key={v.id}
                      className={`rounded-xl border bg-white p-3 text-xs transition ${
                        v.approved
                          ? hasWarnings
                            ? 'border-amber-300'
                            : 'border-emerald-200'
                          : 'border-slate-200 opacity-80'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-slate-800">Version {idx + 1}</span>
                          {variantHasHtml && (
                            <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
                              HTML
                            </span>
                          )}
                          {hasWarnings ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                              <AlertTriangle className="h-3 w-3" /> Check text
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                              <CheckCircle2 className="h-3 w-3 text-emerald-600" /> Links &amp; tags OK
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {(variantHasHtml || isEditingThis) && (
                            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
                              <button
                                type="button"
                                onClick={() =>
                                  setVariantViewModes((prev) => ({
                                    ...prev,
                                    [v.id]: 'preview',
                                  }))
                                }
                                className={`rounded-md px-2 py-0.5 ${
                                  activeViewMode === 'preview'
                                    ? 'bg-white text-indigo-700 shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                Preview
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setVariantViewModes((prev) => ({
                                    ...prev,
                                    [v.id]: 'html',
                                  }))
                                }
                                className={`rounded-md px-2 py-0.5 ${
                                  activeViewMode === 'html'
                                    ? 'bg-white text-indigo-700 shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                HTML
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setVariantViewModes((prev) => ({
                                    ...prev,
                                    [v.id]: 'text',
                                  }))
                                }
                                className={`rounded-md px-2 py-0.5 ${
                                  activeViewMode === 'text'
                                    ? 'bg-white text-indigo-700 shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                Text
                              </button>
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              setEditingVariantId(isEditingThis ? null : v.id)
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            <Edit3 className="h-3 w-3" />
                            {isEditingThis ? 'Done' : 'Edit'}
                          </button>
                          <label
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 font-semibold transition ${
                              v.approved
                                ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                                : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={v.approved}
                              onChange={(e) =>
                                handleUpdateVariant(v.id, { approved: e.target.checked })
                              }
                              className="h-3.5 w-3.5 rounded text-emerald-600 focus:ring-emerald-500"
                            />
                            <span>{v.approved ? 'Included' : 'Include'}</span>
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setVariants((prev) =>
                                prev.filter((item) => item.id !== v.id)
                              );
                              if (editingVariantId === v.id) setEditingVariantId(null);
                            }}
                            title="Delete version"
                            className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {hasWarnings && (
                        <ul className="mt-2 list-disc space-y-0.5 rounded-lg bg-amber-50 px-5 py-1.5 text-[11px] text-amber-900">
                          {v.validationWarnings.map((w, wi) => (
                            <li key={wi}>{w}</li>
                          ))}
                        </ul>
                      )}

                      {isEditingThis ? (
                        <div className="mt-2.5 space-y-2 border-t border-slate-100 pt-2.5">
                          <input
                            type="text"
                            value={v.subject}
                            onChange={(e) =>
                              handleUpdateVariant(v.id, { subject: e.target.value })
                            }
                            placeholder="Subject line..."
                            className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none"
                          />
                          {activeViewMode === 'preview' ? (
                            variantHasHtml ? (
                              <HtmlEmailPreview
                                html={v.bodyHtml}
                                title={`Version ${idx + 1} Live Preview`}
                                className="h-56"
                              />
                            ) : (
                              <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 whitespace-pre-wrap text-slate-700">
                                {v.bodyText || '(Empty body)'}
                              </div>
                            )
                          ) : activeViewMode === 'html' ? (
                            <textarea
                              rows={6}
                              value={v.bodyHtml}
                              onChange={(e) =>
                                handleUpdateVariant(v.id, { bodyHtml: e.target.value })
                              }
                              placeholder="<p>HTML version body...</p>"
                              className="w-full rounded-lg border border-slate-300 p-2.5 font-mono text-xs leading-relaxed text-slate-700 focus:border-indigo-500 focus:outline-none"
                            />
                          ) : (
                            <textarea
                              rows={5}
                              value={v.bodyText}
                              onChange={(e) =>
                                handleUpdateVariant(v.id, { bodyText: e.target.value })
                              }
                              placeholder="Email body..."
                              className="w-full rounded-lg border border-slate-300 p-2.5 text-xs leading-relaxed text-slate-700 focus:border-indigo-500 focus:outline-none"
                            />
                          )}
                        </div>
                      ) : variantHasHtml && activeViewMode === 'preview' ? (
                        <div className="mt-2 space-y-1.5 rounded-lg bg-slate-50/80 p-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="truncate font-semibold text-slate-900">
                              Subject: {v.subject || '(No subject)'}
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedVariantIds((prev) => ({
                                  ...prev,
                                  [v.id]: !isExpanded,
                                }))
                              }
                              className="shrink-0 text-[11px] font-semibold text-indigo-700 hover:underline"
                            >
                              {isExpanded ? 'Compact' : 'Expand'}
                            </button>
                          </div>
                          <HtmlEmailPreview
                            html={v.bodyHtml}
                            title={`Version ${idx + 1} HTML Preview`}
                            className={isExpanded ? 'h-80' : 'h-44'}
                          />
                        </div>
                      ) : variantHasHtml && activeViewMode === 'html' ? (
                        <div
                          onClick={() => setEditingVariantId(v.id)}
                          className="mt-2 cursor-pointer rounded-lg bg-slate-50/80 px-3 py-2 hover:bg-slate-100/80"
                          title="Click to edit this HTML version"
                        >
                          <div className="truncate font-semibold text-slate-900">
                            {v.subject || '(No subject)'}
                          </div>
                          <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-slate-600">
                            {v.bodyHtml}
                          </pre>
                        </div>
                      ) : (
                        <div
                          onClick={() => setEditingVariantId(v.id)}
                          className="mt-2 cursor-pointer rounded-lg bg-slate-50/80 px-3 py-2 hover:bg-slate-100/80"
                          title="Click to edit this version"
                        >
                          <div className="truncate font-semibold text-slate-900">
                            {v.subject || '(No subject)'}
                          </div>
                          <div className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-slate-600">
                            {v.bodyText || '(Empty body)'}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {showOptions && (
          <div className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Protected Words / Promo Codes (never changed by AI)
                </label>
                <input
                  type="text"
                  placeholder="e.g. SAVE25, Jan 31, MyBrand"
                  value={protectedTokensRaw}
                  onChange={(e) => setProtectedTokensRaw(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Duplicate Cooldown Protection
                </label>
                <select
                  value={dedupeDays}
                  onChange={(e) => setDedupeDays(Number(e.target.value))}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium focus:border-indigo-500 focus:outline-none"
                >
                  <option value={0}>Off (send to everyone in list)</option>
                  <option value={1}>Skip if emailed in last 1 day</option>
                  <option value={3}>Skip if emailed in last 3 days</option>
                  <option value={7}>Skip if emailed in last 7 days</option>
                  <option value={14}>Skip if emailed in last 14 days</option>
                  <option value={30}>Skip if emailed in last 30 days</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="flex items-center gap-1 text-xs font-semibold text-slate-700">
                  <Calendar className="h-3.5 w-3.5 text-indigo-600" />
                  Schedule Start (Optional)
                </label>
                <input
                  type="datetime-local"
                  value={scheduledAtInput}
                  onChange={(e) => setScheduledAtInput(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="flex items-center gap-1 text-xs font-semibold text-slate-700">
                  <Clock className="h-3.5 w-3.5 text-indigo-600" />
                  Send Window Start (Local)
                </label>
                <input
                  type="time"
                  value={sendWindowStart}
                  onChange={(e) => setSendWindowStart(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="flex items-center gap-1 text-xs font-semibold text-slate-700">
                  <Clock className="h-3.5 w-3.5 text-indigo-600" />
                  Send Window End (Local)
                </label>
                <input
                  type="time"
                  value={sendWindowEnd}
                  onChange={(e) => setSendWindowEnd(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 pt-1 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={includeUnsubscribe}
                onChange={(e) => setIncludeUnsubscribe(e.target.checked)}
                className="h-4 w-4 rounded text-indigo-600"
              />
              Include Unsubscribe / Opt-out line at bottom (helps avoid spam)
            </label>
          </div>
        )}

        {/* Live Pre-Send Content & Spam Check */}
        <div
          className={`mt-4 rounded-xl border px-3.5 py-2.5 text-xs ${
            lintWarnings.length === 0
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
              : 'border-amber-200 bg-amber-50/80 text-amber-950'
          }`}
        >
          {lintWarnings.length === 0 ? (
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>Pre-send check passed — variables & deliverability basics look clean.</span>
            </div>
          ) : (
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 font-bold">
                <ShieldCheck className="h-4 w-4 shrink-0 text-amber-600" />
                Pre-Send Deliverability Hints ({lintWarnings.length})
              </div>
              <ul className="list-disc space-y-0.5 pl-5 text-[11px]">
                {lintWarnings.map((w) => (
                  <li key={w.code}>{w.message}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {previews.length > 0 && (
          <div className="mt-4 space-y-2">
            {previews.some((p) => p.bodyHtml.trim().length > 0) && (
              <div className="flex items-center justify-end gap-2 text-xs">
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 font-semibold">
                  <button
                    type="button"
                    onClick={() => setSamplePreviewMode('preview')}
                    className={`rounded-md px-2.5 py-1 ${
                      samplePreviewMode === 'preview'
                        ? 'bg-white text-indigo-700 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    HTML Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => setSamplePreviewMode('text')}
                    className={`rounded-md px-2.5 py-1 ${
                      samplePreviewMode === 'text'
                        ? 'bg-white text-indigo-700 shadow-xs'
                        : 'text-slate-600'
                    }`}
                  >
                    Plain Text
                  </button>
                </div>
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {previews.map((p, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-indigo-200 bg-indigo-50/30 p-3.5 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-indigo-900">Sample #{idx + 1}</span>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                      {p.providerLabel}
                    </span>
                  </div>
                  <div className="mt-1.5 font-semibold text-slate-900">
                    Subject: {p.subject}
                  </div>
                  {samplePreviewMode === 'preview' && p.bodyHtml.trim() ? (
                    <div className="mt-1.5">
                      <HtmlEmailPreview
                        html={p.bodyHtml}
                        title={`Sample ${idx + 1} HTML Preview`}
                        className="h-52"
                      />
                    </div>
                  ) : (
                    <div className="mt-1.5 max-h-36 overflow-auto whitespace-pre-wrap rounded-lg bg-white p-2.5 text-slate-700">
                      {p.bodyText}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Test Send + Launch Row */}
        <div className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="email"
              placeholder="Send 1 test email to..."
              value={testEmail}
              onChange={(e) => setTestEmail(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none sm:w-52"
            />
            <button
              type="button"
              disabled={sendingTest}
              onClick={handleSendTest}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5" />
              {sendingTest ? 'Sending...' : 'Send Test'}
            </button>
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            {editingCampaign && (
              <button
                type="button"
                disabled={submitting}
                onClick={handleResetCompose}
                className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleCreateCampaign(false)}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Eye className="h-4 w-4" />{' '}
              {editingCampaign
                ? isPausedEdit
                  ? 'Save Changes (Keep Paused)'
                  : 'Save Draft Changes'
                : 'Save Draft'}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleCreateCampaign(true)}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60"
            >
              <Play className="h-4 w-4" />
              {submitting
                ? 'Saving...'
                : isFutureSchedule
                  ? 'Schedule Campaign'
                  : editingCampaign
                    ? isPausedEdit
                      ? 'Save & Resume'
                      : 'Save & Launch'
                    : 'Send Campaign Now'}
            </button>
          </div>
        </div>
      </section>

      {/* Inline Quick Add From Email Modal */}
      <SenderFormModal
        open={quickAddSenderOpen}
        editingSender={null}
        presets={presets}
        onClose={() => setQuickAddSenderOpen(false)}
        onToast={onToast}
        onSaved={async (saved) => {
          await onRefresh();
          if (fromMode === 'single') {
            setSingleSenderId(saved.id);
          } else if (fromMode === 'multi') {
            setMultiSenderIds((prev) => (prev.includes(saved.id) ? prev : [...prev, saved.id]));
          }
        }}
      />
    </div>
  );
};
