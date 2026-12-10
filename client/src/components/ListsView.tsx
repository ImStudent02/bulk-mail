import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Check,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Globe,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  ParsedListPreview,
  RecipientListSummary,
  RecipientRow,
  SenderDTO,
  SuppressionDTO,
} from '../../../shared/types';
import { api } from '../api';

interface ListsViewProps {
  lists: RecipientListSummary[];
  suppressions: SuppressionDTO[];
  senders?: SenderDTO[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export const ListsView: React.FC<ListsViewProps> = ({
  lists,
  suppressions,
  senders = [],
  onRefresh,
  onToast,
}) => {
  const [subTab, setSubTab] = useState<'lists' | 'suppressions'>('lists');
  const [listName, setListName] = useState('');
  const [rawText, setRawText] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [emailColumn, setEmailColumn] = useState('');
  const [nameColumn, setNameColumn] = useState('');
  const [preview, setPreview] = useState<ParsedListPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [importing, setImporting] = useState(false);

  const [inspectingList, setInspectingList] = useState<{
    list: RecipientListSummary;
    recipients: RecipientRow[];
  } | null>(null);
  const [inspectFilter, setInspectFilter] = useState<'all' | 'valid' | 'warnings' | 'invalid'>('all');
  const [inspectQuery, setInspectQuery] = useState('');
  const [editingRecipientId, setEditingRecipientId] = useState<number | null>(null);
  const [editingEmailValue, setEditingEmailValue] = useState('');
  const [editingNameValue, setEditingNameValue] = useState('');
  const [savingRecipient, setSavingRecipient] = useState(false);
  const [selectedRecipientIds, setSelectedRecipientIds] = useState<Set<number>>(
    () => new Set()
  );
  const [lastSelectedRecipientId, setLastSelectedRecipientId] = useState<number | null>(null);
  const [bulkRecipientBusy, setBulkRecipientBusy] = useState(false);
  const [verifyingListId, setVerifyingListId] = useState<number | null>(null);
  const verifyingDomains = verifyingListId !== null;
  const [domainCheckNote, setDomainCheckNote] = useState<string | null>(null);
  const [exportingListId, setExportingListId] = useState<number | null>(null);

  const [newSuppressEmail, setNewSuppressEmail] = useState('');
  const [newSuppressReason, setNewSuppressReason] = useState('manual');
  const [selectedSuppressionIds, setSelectedSuppressionIds] = useState<Set<number>>(
    () => new Set()
  );
  const [bulkSuppressionBusy, setBulkSuppressionBusy] = useState(false);
  const [syncingInboxBounces, setSyncingInboxBounces] = useState(false);

  const imapSenders = useMemo(
    () => senders.filter((s) => Boolean(s.imapHost && s.imapHost.trim())),
    [senders]
  );

  const buildFormData = (overrides?: {
    sheet?: string;
    emailCol?: string;
    nameCol?: string;
  }) => {
    const fd = new FormData();
    if (selectedFile) {
      fd.append('file', selectedFile);
    } else {
      fd.append('rawText', rawText);
      fd.append('filename', 'pasted-list.txt');
    }
    if (listName.trim()) fd.append('listName', listName.trim());
    const sh = overrides?.sheet ?? selectedSheet;
    const ec = overrides?.emailCol ?? emailColumn;
    const nc = overrides?.nameCol ?? nameColumn;
    if (sh) fd.append('selectedSheet', sh);
    if (ec) fd.append('emailColumn', ec);
    if (nc !== undefined && nc !== '') fd.append('nameColumn', nc);
    return fd;
  };

  const handlePreview = async (
    fileOverride?: File | null,
    overrides?: { sheet?: string; emailCol?: string; nameCol?: string }
  ) => {
    const fileToUse = fileOverride !== undefined ? fileOverride : selectedFile;
    if (!fileToUse && !rawText.trim()) {
      onToast('Upload an Excel/CSV/TXT file or paste email addresses first.', 'error');
      return;
    }
    setLoadingPreview(true);
    try {
      const fd = new FormData();
      if (fileToUse) {
        fd.append('file', fileToUse);
      } else {
        fd.append('rawText', rawText);
        fd.append('filename', 'pasted-list.txt');
      }
      if (overrides?.sheet ?? selectedSheet) {
        fd.append('selectedSheet', overrides?.sheet ?? selectedSheet);
      }
      if (overrides?.emailCol ?? emailColumn) {
        fd.append('emailColumn', overrides?.emailCol ?? emailColumn);
      }
      if (overrides?.nameCol ?? nameColumn) {
        fd.append('nameColumn', overrides?.nameCol ?? nameColumn);
      }

      const res = await api.previewList(fd);
      setPreview(res);
      setSelectedSheet(res.selectedSheet);
      setEmailColumn(res.detectedEmailColumn);
      setNameColumn(res.detectedNameColumn);
      if (!listName.trim()) {
        setListName(res.filename.replace(/\.[^.]+$/, ''));
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Preview failed', 'error');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleImport = async () => {
    if (!selectedFile && !rawText.trim()) {
      onToast('Nothing to import.', 'error');
      return;
    }
    setImporting(true);
    try {
      const fd = buildFormData();
      const res = await api.importList(fd);
      onToast(
        `Imported "${res.list.name}" (${res.list.validCount} valid of ${res.list.totalCount} rows).`
      );
      setSelectedFile(null);
      setRawText('');
      setListName('');
      setPreview(null);
      setSelectedSheet('');
      setEmailColumn('');
      setNameColumn('');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Import failed', 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleInspect = async (
    id: number,
    initialFilter: 'all' | 'valid' | 'warnings' | 'invalid' = 'all'
  ) => {
    try {
      const res = await api.getListRecipients(id, 10000);
      setInspectFilter(initialFilter);
      setInspectQuery('');
      setEditingRecipientId(null);
      setSelectedRecipientIds(new Set());
      setLastSelectedRecipientId(null);
      setDomainCheckNote(null);
      setInspectingList(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load list', 'error');
    }
  };

  const inspectCounts = useMemo(() => {
    const list = inspectingList?.recipients ?? [];
    const valid = list.filter((r) => r.isValid).length;
    const warnings = list.filter((r) => Boolean(r.qualityWarning)).length;
    const invalid = list.length - valid;
    return { all: list.length, valid, warnings, invalid };
  }, [inspectingList]);

  const filteredInspectRecipients = useMemo(() => {
    const rows = inspectingList?.recipients ?? [];
    const q = inspectQuery.trim().toLowerCase();
    return rows.filter((r) => {
      if (inspectFilter === 'valid' && !r.isValid) return false;
      if (inspectFilter === 'warnings' && !r.qualityWarning) return false;
      if (inspectFilter === 'invalid' && r.isValid) return false;
      if (q) {
        const hay = `${r.email} ${r.name} ${r.variables?.school ?? ''} ${r.variables?.institution ?? ''} ${r.qualityWarning ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [inspectingList, inspectFilter, inspectQuery]);

  const selectableFilteredIds = useMemo(
    () =>
      filteredInspectRecipients
        .map((r) => r.id)
        .filter((id): id is number => id !== undefined),
    [filteredInspectRecipients]
  );

  const allFilteredSelected =
    selectableFilteredIds.length > 0 &&
    selectableFilteredIds.every((id) => selectedRecipientIds.has(id));

  const selectedRecipientRows = useMemo(
    () =>
      (inspectingList?.recipients ?? []).filter(
        (r) => r.id !== undefined && selectedRecipientIds.has(r.id)
      ),
    [inspectingList, selectedRecipientIds]
  );

  const selectedFixableRows = useMemo(
    () => selectedRecipientRows.filter((r) => Boolean(r.suggestedEmail)),
    [selectedRecipientRows]
  );

  const selectedSuppressibleEmails = useMemo(
    () =>
      selectedRecipientRows
        .filter((r) => Boolean(r.email) && !r.isSuppressed)
        .map((r) => r.email),
    [selectedRecipientRows]
  );

  const toggleRecipientSelection = (recipientId: number, shiftKey: boolean) => {
    setSelectedRecipientIds((prev) => {
      const next = new Set(prev);
      const shouldSelect = !next.has(recipientId);

      if (shiftKey && lastSelectedRecipientId !== null) {
        const startIdx = selectableFilteredIds.indexOf(lastSelectedRecipientId);
        const endIdx = selectableFilteredIds.indexOf(recipientId);
        if (startIdx !== -1 && endIdx !== -1) {
          const [from, to] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          for (let i = from; i <= to; i++) {
            const idInRange = selectableFilteredIds[i];
            if (shouldSelect) {
              next.add(idInRange);
            } else {
              next.delete(idInRange);
            }
          }
          return next;
        }
      }

      if (shouldSelect) {
        next.add(recipientId);
      } else {
        next.delete(recipientId);
      }
      return next;
    });
    setLastSelectedRecipientId(recipientId);
  };

  const toggleSelectAllFiltered = () => {
    setSelectedRecipientIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const id of selectableFilteredIds) next.delete(id);
      } else {
        for (const id of selectableFilteredIds) next.add(id);
      }
      return next;
    });
  };

  const handleSaveRecipientEdit = async (
    recipientId: number,
    emailOverride?: string,
    nameOverride?: string
  ) => {
    if (!inspectingList) return;
    setSavingRecipient(true);
    try {
      const nextEmail = emailOverride ?? editingEmailValue;
      const nextName =
        nameOverride !== undefined
          ? nameOverride
          : editingRecipientId === recipientId
            ? editingNameValue
            : undefined;
      const res = await api.updateListRecipient(inspectingList.list.id, recipientId, {
        email: nextEmail,
        ...(nextName !== undefined ? { name: nextName } : {}),
      });
      setInspectingList((prev) =>
        prev
          ? {
              list: res.list,
              recipients: prev.recipients.map((r) =>
                r.id === recipientId ? res.recipient : r
              ),
            }
          : null
      );
      setEditingRecipientId(null);
      await onRefresh();
      onToast(
        res.recipient.isValid
          ? `Saved ${res.recipient.email} (valid).`
          : `Saved "${res.recipient.email}" (still not valid format).`,
        res.recipient.isValid ? 'success' : 'error'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setSavingRecipient(false);
    }
  };

  const handleDeleteRecipientRow = async (recipientId: number) => {
    if (!inspectingList) return;
    try {
      const res = await api.deleteListRecipient(inspectingList.list.id, recipientId);
      setInspectingList((prev) =>
        prev
          ? {
              list: res.list,
              recipients: prev.recipients.filter((r) => r.id !== recipientId),
            }
          : null
      );
      setSelectedRecipientIds((prev) => {
        if (!prev.has(recipientId)) return prev;
        const next = new Set(prev);
        next.delete(recipientId);
        return next;
      });
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const handleBulkDeleteRecipients = async () => {
    if (!inspectingList || selectedRecipientIds.size === 0) return;
    const ids = Array.from(selectedRecipientIds);
    setBulkRecipientBusy(true);
    try {
      const res = await api.bulkDeleteListRecipients(inspectingList.list.id, ids);
      const removedSet = new Set(ids);
      setInspectingList((prev) =>
        prev
          ? {
              list: res.list,
              recipients: prev.recipients.filter(
                (r) => r.id === undefined || !removedSet.has(r.id)
              ),
            }
          : null
      );
      setSelectedRecipientIds(new Set());
      setLastSelectedRecipientId(null);
      await onRefresh();
      onToast(`Removed ${res.deletedCount} recipient row${res.deletedCount === 1 ? '' : 's'}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Bulk delete failed', 'error');
    } finally {
      setBulkRecipientBusy(false);
    }
  };

  const handleBulkFixTypos = async () => {
    if (!inspectingList || selectedFixableRows.length === 0) return;
    const updates = selectedFixableRows
      .filter((r) => r.id !== undefined && r.suggestedEmail)
      .map((r) => ({ id: r.id!, email: r.suggestedEmail! }));
    if (updates.length === 0) return;

    setBulkRecipientBusy(true);
    try {
      const res = await api.bulkUpdateListRecipients(inspectingList.list.id, updates);
      const updatedMap = new Map(
        res.updated
          .filter((u) => u.id !== undefined)
          .map((u) => [u.id!, u] as const)
      );
      setInspectingList((prev) =>
        prev
          ? {
              list: res.list,
              recipients: prev.recipients.map((r) =>
                r.id !== undefined && updatedMap.has(r.id) ? updatedMap.get(r.id)! : r
              ),
            }
          : null
      );
      setSelectedRecipientIds(new Set());
      await onRefresh();
      const dupNote =
        res.skippedDuplicates.length > 0
          ? ` (${res.skippedDuplicates.length} skipped — already in list)`
          : '';
      onToast(`Applied ${res.updated.length} typo fix${res.updated.length === 1 ? '' : 'es'}${dupNote}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Bulk fix failed', 'error');
    } finally {
      setBulkRecipientBusy(false);
    }
  };

  const handleBulkSuppressSelected = async () => {
    if (!inspectingList || selectedSuppressibleEmails.length === 0) return;
    setBulkRecipientBusy(true);
    try {
      const res = await api.bulkAddSuppressions(selectedSuppressibleEmails, 'manual');
      const blocked = new Set(selectedSuppressibleEmails.map((e) => e.toLowerCase()));
      setInspectingList((prev) =>
        prev
          ? {
              ...prev,
              recipients: prev.recipients.map((r) =>
                blocked.has(r.email.toLowerCase()) ? { ...r, isSuppressed: true } : r
              ),
            }
          : null
      );
      setSelectedRecipientIds(new Set());
      await onRefresh();
      onToast(`Added ${res.addedCount} address${res.addedCount === 1 ? '' : 'es'} to suppression list.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Bulk suppress failed', 'error');
    } finally {
      setBulkRecipientBusy(false);
    }
  };

  const handleVerifyDomains = async (listId: number) => {
    setVerifyingListId(listId);
    try {
      const res = await api.verifyListDomains(listId);
      const reloaded = await api.getListRecipients(listId, 10000);
      setInspectQuery('');
      setEditingRecipientId(null);
      setInspectingList(reloaded);
      await onRefresh();

      const msg =
        res.deadRecipientCount > 0
          ? `Checked ${res.checkedDomains} unique domain(s): flagged ${res.deadRecipientCount} address(es) on ${res.deadDomainCount} dead/NXDOMAIN domain(s) as invalid${res.timeoutDomains > 0 ? ` (${res.timeoutDomains} timed out)` : ''}.`
          : `Checked ${res.checkedDomains} unique domain(s): no dead domains found${res.timeoutDomains > 0 ? ` (${res.timeoutDomains} timed out and kept valid)` : ''}.`;
      setDomainCheckNote(msg);

      if (res.deadRecipients.length > 0) {
        setSelectedRecipientIds(new Set(res.deadRecipients.map((d) => d.id)));
        setInspectFilter('invalid');
      } else {
        setSelectedRecipientIds(new Set());
      }
      onToast(msg, res.deadRecipientCount > 0 ? 'error' : 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Domain verification failed', 'error');
    } finally {
      setVerifyingListId(null);
    }
  };

  const handleExportListCsv = async (
    listId: number,
    mode: 'clean' | 'all' | 'invalid' = 'clean'
  ) => {
    setExportingListId(listId);
    try {
      const res = await api.exportListCsv(listId, mode);
      onToast(
        `Exported ${res.exportedCount} contact${res.exportedCount === 1 ? '' : 's'} to ${res.filename}${res.excludedCount > 0 ? ` (excluded ${res.excludedCount} invalid/suppressed)` : ''}.`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Export failed', 'error');
    } finally {
      setExportingListId(null);
    }
  };

  const handleSyncAllInboxBounces = async () => {
    if (imapSenders.length === 0) {
      onToast('No sender account has IMAP configured. Edit your Gmail/SMTP sender and verify IMAP Host.', 'error');
      return;
    }
    setSyncingInboxBounces(true);
    let totalChecked = 0;
    let totalBounces = 0;
    let totalUnsubs = 0;
    const errors: string[] = [];

    try {
      for (const s of imapSenders) {
        const res = await api.syncSenderImap(s.id);
        totalChecked += res.checkedMessages;
        totalBounces += res.bouncesAdded;
        totalUnsubs += res.unsubscribesAdded;
        if (!res.ok) errors.push(`${s.email}: ${res.message}`);
      }
      await onRefresh();
      if (errors.length > 0 && totalChecked === 0) {
        onToast(errors[0], 'error');
      } else {
        onToast(
          `Checked ${totalChecked} recent inbox email(s): added ${totalBounces} bounce(s) and ${totalUnsubs} unsubscribe(s).`
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Inbox bounce sync failed', 'error');
    } finally {
      setSyncingInboxBounces(false);
    }
  };

  const handleDeleteList = async (list: RecipientListSummary) => {
    if (!confirm(`Delete recipient list "${list.name}"?`)) return;
    try {
      await api.deleteList(list.id);
      onToast(`Deleted "${list.name}".`);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const handleAddSuppression = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSuppressEmail.trim()) return;
    try {
      await api.addSuppression(newSuppressEmail.trim(), newSuppressReason);
      setNewSuppressEmail('');
      onToast('Added to suppression list.');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to add suppression', 'error');
    }
  };

  const handleRemoveSuppression = async (id: number) => {
    try {
      await api.removeSuppression(id);
      setSelectedSuppressionIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove', 'error');
    }
  };

  const handleBulkRemoveSuppressions = async () => {
    if (selectedSuppressionIds.size === 0) return;
    const ids = Array.from(selectedSuppressionIds);
    setBulkSuppressionBusy(true);
    try {
      const res = await api.bulkRemoveSuppressions(ids);
      setSelectedSuppressionIds(new Set());
      await onRefresh();
      onToast(`Removed ${res.deletedCount} suppression entr${res.deletedCount === 1 ? 'y' : 'ies'}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Bulk remove failed', 'error');
    } finally {
      setBulkSuppressionBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header + Sub-tabs */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div>
          <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
            Email Lists & Suppressions
          </h1>
          <p className="mt-0.5 text-sm text-slate-600">
            Upload Excel (.xlsx/.xls), CSV, or TXT files—extra columns become{' '}
            <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">{'{{variables}}'}</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={syncingInboxBounces}
            onClick={() => void handleSyncAllInboxBounces()}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-60"
            title="Scan your configured Gmail / IMAP inbox for bounced emails (including Address not found / NXDOMAIN)"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingInboxBounces ? 'animate-spin' : ''}`} />
            {syncingInboxBounces ? 'Scanning Inbox...' : 'Sync Bounces (Inbox)'}
          </button>

          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setSubTab('lists')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                subTab === 'lists'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Lists ({lists.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('suppressions')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                subTab === 'suppressions'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Unsubscribed / Blocked ({suppressions.length})
            </button>
          </div>
        </div>
      </div>

      {subTab === 'lists' ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Upload / Import Box */}
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-6 sm:p-5">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <FileSpreadsheet className="h-5 w-5 text-indigo-600" />
              Import New Recipient List
            </h2>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                List Name
              </label>
              <input
                type="text"
                placeholder="e.g. December Promo Customers"
                value={listName}
                onChange={(e) => setListName(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 p-5 text-center transition hover:border-indigo-400 hover:bg-indigo-50/40">
              <Upload className="h-7 w-7 text-indigo-600" />
              <span className="mt-2 text-sm font-semibold text-slate-800">
                {selectedFile
                  ? selectedFile.name
                  : 'Tap to upload Excel (.xlsx, .xls), CSV, or TXT'}
              </span>
              <span className="mt-0.5 text-xs text-slate-500">
                Any extra columns (Name, Company, Offer) become personalization tags
              </span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv,.tsv,.txt,.ods"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  setSelectedFile(file);
                  setSelectedSheet('');
                  setEmailColumn('');
                  setNameColumn('');
                  if (file) {
                    void handlePreview(file, { sheet: '', emailCol: '', nameCol: '' });
                  }
                }}
              />
            </label>

            {!selectedFile && (
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Or paste emails / CSV directly
                </label>
                <textarea
                  rows={4}
                  placeholder={'john@example.com\nSarah <sarah@acme.com>\nemail,name,company\nalex@test.com,Alex,TestCo'}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 p-3 font-mono text-xs focus:border-indigo-500 focus:outline-none"
                />
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={loadingPreview}
                onClick={() => handlePreview()}
                className="min-h-[40px] flex-1 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                {loadingPreview ? 'Parsing...' : 'Preview & Detect Columns'}
              </button>
              <button
                type="button"
                disabled={importing || (!selectedFile && !rawText.trim())}
                onClick={handleImport}
                className="min-h-[40px] flex-1 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {importing ? 'Importing...' : 'Save Recipient List'}
              </button>
            </div>

            {preview && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-slate-800">
                    Found {preview.validCount} valid / {preview.totalRows} rows
                  </span>
                  <span className="text-slate-600">
                    {preview.duplicateCount} duplicates · {preview.suppressedCount}{' '}
                    suppressed
                    {(preview.warningCount ?? 0) > 0 && (
                      <span className="ml-1.5 font-semibold text-amber-700">
                        · {preview.warningCount} typo warnings
                      </span>
                    )}
                  </span>
                </div>

                {preview.sheetNames.length > 1 && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-600">
                      Excel Sheet
                    </label>
                    <select
                      value={selectedSheet}
                      onChange={(e) => {
                        setSelectedSheet(e.target.value);
                        void handlePreview(undefined, { sheet: e.target.value });
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      {preview.sheetNames.map((sh) => (
                        <option key={sh} value={sh}>
                          {sh}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600">
                      Email Column
                    </label>
                    <select
                      value={emailColumn}
                      onChange={(e) => {
                        setEmailColumn(e.target.value);
                        void handlePreview(undefined, { emailCol: e.target.value });
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      {preview.columns.map((col) => (
                        <option key={col} value={col}>
                          {col}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600">
                      Name Column (optional)
                    </label>
                    <select
                      value={nameColumn}
                      onChange={(e) => {
                        setNameColumn(e.target.value);
                        void handlePreview(undefined, { nameCol: e.target.value });
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="">(None)</option>
                      {preview.columns.map((col) => (
                        <option key={col} value={col}>
                          {col}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="max-h-44 overflow-auto rounded-lg border border-slate-200 bg-white">
                  <table className="min-w-full divide-y divide-slate-100 text-xs">
                    <thead className="bg-slate-50 text-left text-slate-500">
                      <tr>
                        <th className="px-2.5 py-1.5">Email</th>
                        <th className="px-2.5 py-1.5">Name</th>
                        <th className="px-2.5 py-1.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {preview.sampleRows.map((r, i) => (
                        <tr key={`${r.email}-${i}`}>
                          <td className="px-2.5 py-1.5 font-medium text-slate-800">
                            {r.email}
                          </td>
                          <td className="px-2.5 py-1.5 text-slate-600">{r.name || '—'}</td>
                          <td className="px-2.5 py-1.5">
                            {!r.isValid ? (
                              <span className="text-rose-600">Invalid</span>
                            ) : r.isSuppressed ? (
                              <span className="text-amber-700">Suppressed</span>
                            ) : (
                              <span className="text-emerald-700">Ready</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Saved Lists */}
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-6 sm:p-5">
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Users className="h-5 w-5 text-indigo-600" />
              Saved Recipient Lists
            </h2>

            {lists.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500">
                No recipient lists imported yet.
              </p>
            ) : (
              <div className="space-y-3">
                {lists.map((list) => (
                  <div
                    key={list.id}
                    className="rounded-xl border border-slate-200 p-3.5 transition hover:border-slate-300"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-bold text-slate-900">
                          {list.name}
                        </h3>
                        <p className="mt-0.5 text-xs text-slate-500">
                          File: {list.sourceFilename} · {list.validCount} valid /{' '}
                          {list.totalCount} total
                        </p>
                        {list.columns.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1">
                            {list.columns.map((col) => (
                              <span
                                key={col}
                                className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700"
                              >
                                {`{{${col}}}`}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                        {list.totalCount > list.validCount && (
                          <button
                            type="button"
                            onClick={() => void handleInspect(list.id, 'invalid')}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                          >
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                            Fix {list.totalCount - list.validCount} invalid
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={exportingListId === list.id}
                          onClick={() => void handleExportListCsv(list.id, 'clean')}
                          title="Export cleaned CSV (skips invalid, dead-MX, and suppressed/bounced emails)"
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60"
                        >
                          <Download className="h-3.5 w-3.5" />
                          {exportingListId === list.id ? 'Exporting...' : 'Export CSV'}
                        </button>
                        <button
                          type="button"
                          disabled={verifyingDomains}
                          onClick={() => void handleVerifyDomains(list.id)}
                          title="Verify unique domains via DNS MX lookup to catch dead/NXDOMAIN addresses"
                          className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-60"
                        >
                          <Globe className="h-3.5 w-3.5" />
                          {verifyingListId === list.id ? 'Checking...' : 'Check MX'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleInspect(list.id, 'all')}
                          className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Eye className="inline h-3.5 w-3.5" /> View
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteList(list)}
                          className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <Ban className="h-5 w-5 text-rose-600" />
                Suppression / Unsubscribe List
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Any email here is automatically skipped across all campaigns.
              </p>
            </div>
            <button
              type="button"
              disabled={syncingInboxBounces}
              onClick={() => void handleSyncAllInboxBounces()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingInboxBounces ? 'animate-spin' : ''}`} />
              {syncingInboxBounces
                ? 'Scanning Inbox...'
                : imapSenders.length > 0
                  ? `Sync Bounces from Inbox (${imapSenders.length})`
                  : 'Sync Bounces from Inbox'}
            </button>
          </div>

          <form
            onSubmit={handleAddSuppression}
            className="mt-4 flex flex-col gap-2 sm:flex-row"
          >
            <input
              type="email"
              required
              placeholder="email@example.com"
              value={newSuppressEmail}
              onChange={(e) => setNewSuppressEmail(e.target.value)}
              className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <select
              value={newSuppressReason}
              onChange={(e) => setNewSuppressReason(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="unsubscribed">Unsubscribed</option>
              <option value="bounced">Hard Bounced</option>
              <option value="manual">Manual Block</option>
            </select>
            <button
              type="submit"
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" /> Block Email
            </button>
          </form>

          {suppressions.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={
                    suppressions.length > 0 &&
                    suppressions.every((s) => selectedSuppressionIds.has(s.id))
                  }
                  onChange={() => {
                    const allSelected = suppressions.every((s) =>
                      selectedSuppressionIds.has(s.id)
                    );
                    setSelectedSuppressionIds(
                      allSelected ? new Set() : new Set(suppressions.map((s) => s.id))
                    );
                  }}
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                Select all ({suppressions.length})
              </label>
              {selectedSuppressionIds.size > 0 && (
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-700">
                    {selectedSuppressionIds.size} selected
                  </span>
                  <button
                    type="button"
                    disabled={bulkSuppressionBusy}
                    onClick={() => void handleBulkRemoveSuppressions()}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Unblock Selected ({selectedSuppressionIds.size})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedSuppressionIds(new Set())}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-600 hover:bg-slate-100"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
            {suppressions.length === 0 ? (
              <p className="p-6 text-center text-sm text-slate-500">
                Suppression list is empty.
              </p>
            ) : (
              suppressions.map((s) => (
                <div
                  key={s.id}
                  className={`flex items-center justify-between gap-3 px-4 py-2.5 text-sm ${
                    selectedSuppressionIds.has(s.id) ? 'bg-indigo-50/60' : ''
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={selectedSuppressionIds.has(s.id)}
                      onChange={() => {
                        setSelectedSuppressionIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(s.id)) {
                            next.delete(s.id);
                          } else {
                            next.add(s.id);
                          }
                          return next;
                        });
                      }}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <div className="min-w-0">
                      <span className="font-medium text-slate-900">{s.email}</span>
                      <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                        {s.reason}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveSuppression(s.id)}
                    className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Inspect & Fix Modal */}
      {inspectingList && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4">
          <div className="flex max-h-[88vh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl sm:max-w-3xl sm:rounded-2xl">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
              <div>
                <h3 className="font-bold text-slate-900">{inspectingList.list.name}</h3>
                <p className="text-xs text-slate-500">
                  {inspectingList.list.validCount} valid of {inspectingList.list.totalCount}{' '}
                  saved rows — edit OCR typos, verify domains, or remove bad rows
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={exportingListId === inspectingList.list.id}
                  onClick={() => void handleExportListCsv(inspectingList.list.id, 'clean')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-60"
                  title="Download clean CSV excluding invalid, dead-domain, and suppressed emails"
                >
                  <Download className="h-3.5 w-3.5" />
                  {exportingListId === inspectingList.list.id ? 'Exporting...' : 'Export Clean CSV'}
                </button>
                <button
                  type="button"
                  disabled={verifyingDomains}
                  onClick={() => void handleVerifyDomains(inspectingList.list.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-60"
                  title="Check unique recipient domains for missing MX / NXDOMAIN records"
                >
                  <Globe className="h-3.5 w-3.5" />
                  {verifyingDomains ? 'Checking MX...' : 'Check Domains (MX)'}
                </button>
                <button
                  type="button"
                  onClick={() => setInspectingList(null)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {domainCheckNote && (
              <div className="flex items-center justify-between gap-2 border-b border-indigo-100 bg-indigo-50/70 px-5 py-2 text-xs text-indigo-950">
                <span>{domainCheckNote}</span>
                <button
                  type="button"
                  onClick={() => setDomainCheckNote(null)}
                  className="rounded p-0.5 text-indigo-700 hover:bg-indigo-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5">
              <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setInspectFilter('all')}
                  className={`rounded-md px-2.5 py-1 transition ${
                    inspectFilter === 'all'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All ({inspectCounts.all})
                </button>
                <button
                  type="button"
                  onClick={() => setInspectFilter('valid')}
                  className={`rounded-md px-2.5 py-1 transition ${
                    inspectFilter === 'valid'
                      ? 'bg-white text-emerald-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Valid ({inspectCounts.valid})
                </button>
                <button
                  type="button"
                  onClick={() => setInspectFilter('invalid')}
                  className={`rounded-md px-2.5 py-1 transition ${
                    inspectFilter === 'invalid'
                      ? 'bg-white text-rose-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Invalid ({inspectCounts.invalid})
                </button>
                {inspectCounts.warnings > 0 && (
                  <button
                    type="button"
                    onClick={() => setInspectFilter('warnings')}
                    className={`rounded-md px-2.5 py-1 transition ${
                      inspectFilter === 'warnings'
                        ? 'bg-white text-amber-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Warnings ({inspectCounts.warnings})
                  </button>
                )}
              </div>

              <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search email or school..."
                  value={inspectQuery}
                  onChange={(e) => setInspectQuery(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            {selectedRecipientIds.size > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200 bg-indigo-50 px-5 py-2 text-xs">
                <span className="font-semibold text-indigo-950">
                  {selectedRecipientIds.size} selected
                  <span className="ml-1.5 font-normal text-indigo-700">
                    (Shift+click for range)
                  </span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedFixableRows.length > 0 && (
                    <button
                      type="button"
                      disabled={bulkRecipientBusy}
                      onClick={() => void handleBulkFixTypos()}
                      className="rounded-lg border border-amber-300 bg-amber-100 px-2.5 py-1 font-semibold text-amber-900 hover:bg-amber-200 disabled:opacity-50"
                    >
                      Fix Typos ({selectedFixableRows.length})
                    </button>
                  )}
                  {selectedSuppressibleEmails.length > 0 && (
                    <button
                      type="button"
                      disabled={bulkRecipientBusy}
                      onClick={() => void handleBulkSuppressSelected()}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      <Ban className="h-3 w-3" /> Block ({selectedSuppressibleEmails.length})
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={bulkRecipientBusy}
                    onClick={() => void handleBulkDeleteRecipients()}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete Selected ({selectedRecipientIds.size})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRecipientIds(new Set());
                      setLastSelectedRecipientId(null);
                    }}
                    className="rounded-lg border border-indigo-200 bg-white px-2.5 py-1 font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Clear
                  </button>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-auto">
              <table className="min-w-full divide-y divide-slate-100 text-xs sm:text-sm">
                <thead className="sticky top-0 z-10 bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="w-9 px-3 py-2.5">
                      <input
                        type="checkbox"
                        title="Select all visible rows"
                        checked={allFilteredSelected}
                        disabled={selectableFilteredIds.length === 0}
                        onChange={toggleSelectAllFiltered}
                        className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                    </th>
                    <th className="px-4 py-2.5">Email</th>
                    <th className="px-4 py-2.5">Name / School</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredInspectRecipients.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-4 py-8 text-center text-xs text-slate-500"
                      >
                        No matching recipients in this view.
                      </td>
                    </tr>
                  ) : (
                    filteredInspectRecipients.map((r, i) => {
                      const isEditing = r.id !== undefined && editingRecipientId === r.id;
                      const isSelected = r.id !== undefined && selectedRecipientIds.has(r.id);
                      const secondaryLabel =
                        r.name || r.variables?.school || r.variables?.School || '—';
                      return (
                        <tr
                          key={`${r.id ?? r.email}-${i}`}
                          className={isSelected ? 'bg-indigo-50/50' : undefined}
                        >
                          <td className="px-3 py-2">
                            {r.id !== undefined && (
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => {}}
                                onClick={(e) => toggleRecipientSelection(r.id!, e.shiftKey)}
                                className="h-4 w-4 cursor-pointer rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                              />
                            )}
                          </td>
                          <td className="px-4 py-2 font-medium text-slate-800">
                            {isEditing ? (
                              <input
                                type="text"
                                autoFocus
                                value={editingEmailValue}
                                onChange={(e) => setEditingEmailValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && r.id) {
                                    void handleSaveRecipientEdit(r.id);
                                  } else if (e.key === 'Escape') {
                                    setEditingRecipientId(null);
                                  }
                                }}
                                className="w-full min-w-[200px] rounded-lg border border-indigo-400 px-2.5 py-1 text-xs font-medium focus:outline-none"
                              />
                            ) : (
                              <div>
                                <div>{r.email}</div>
                                {r.qualityWarning && (
                                  <div className="mt-0.5 text-[11px] font-medium text-amber-700">
                                    {r.qualityWarning}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="max-w-[220px] truncate px-4 py-2 text-xs text-slate-600">
                            {isEditing ? (
                              <input
                                type="text"
                                placeholder="Recipient name"
                                value={editingNameValue}
                                onChange={(e) => setEditingNameValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && r.id) {
                                    void handleSaveRecipientEdit(r.id);
                                  } else if (e.key === 'Escape') {
                                    setEditingRecipientId(null);
                                  }
                                }}
                                className="w-full min-w-[160px] rounded-lg border border-slate-300 px-2 py-1 text-xs text-slate-700 focus:border-indigo-400 focus:outline-none"
                              />
                            ) : (
                              secondaryLabel
                            )}
                          </td>
                          <td className="px-4 py-2 text-xs">
                            {!r.isValid ? (
                              <span className="font-semibold text-rose-600">Invalid</span>
                            ) : r.isSuppressed ? (
                              <span className="font-semibold text-amber-700">
                                Suppressed
                              </span>
                            ) : r.qualityWarning ? (
                              <span className="font-semibold text-amber-700">Check</span>
                            ) : (
                              <span className="font-semibold text-emerald-700">Valid</span>
                            )}
                          </td>
                          <td className="px-4 py-2 text-right">
                            {r.id !== undefined && (
                              <div className="inline-flex items-center gap-1">
                                {isEditing ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={savingRecipient}
                                      onClick={() => void handleSaveRecipientEdit(r.id!)}
                                      title="Save email and name"
                                      className="rounded-lg bg-emerald-600 p-1 text-white hover:bg-emerald-700"
                                    >
                                      <Check className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingRecipientId(null)}
                                      title="Cancel"
                                      className="rounded-lg border border-slate-200 p-1 text-slate-600 hover:bg-slate-100"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    {r.suggestedEmail && (
                                      <button
                                        type="button"
                                        disabled={savingRecipient}
                                        onClick={() =>
                                          void handleSaveRecipientEdit(
                                            r.id!,
                                            r.suggestedEmail,
                                            r.name
                                          )
                                        }
                                        title={`Apply suggested fix: ${r.suggestedEmail}`}
                                        className="rounded-lg border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                                      >
                                        Fix typo
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingRecipientId(r.id!);
                                        setEditingEmailValue(r.email);
                                        setEditingNameValue(r.name || '');
                                      }}
                                      title="Edit email and name"
                                      className="rounded-lg p-1 text-indigo-600 hover:bg-indigo-50"
                                    >
                                      <Edit3 className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteRecipientRow(r.id!)}
                                      title="Delete row"
                                      className="rounded-lg p-1 text-rose-600 hover:bg-rose-50"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
