import React, { useState } from 'react';
import {
  Ban,
  Eye,
  FileSpreadsheet,
  Plus,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  ParsedListPreview,
  RecipientListSummary,
  RecipientRow,
  SuppressionDTO,
} from '../../../shared/types';
import { api } from '../api';

interface ListsViewProps {
  lists: RecipientListSummary[];
  suppressions: SuppressionDTO[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export const ListsView: React.FC<ListsViewProps> = ({
  lists,
  suppressions,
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

  const [newSuppressEmail, setNewSuppressEmail] = useState('');
  const [newSuppressReason, setNewSuppressReason] = useState('manual');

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

  const handleInspect = async (id: number) => {
    try {
      const res = await api.getListRecipients(id);
      setInspectingList(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load list', 'error');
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
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove', 'error');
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
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleInspect(list.id)}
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
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Ban className="h-5 w-5 text-rose-600" />
            Suppression / Unsubscribe List
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Any email here is automatically skipped across all campaigns.
          </p>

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

          <div className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200">
            {suppressions.length === 0 ? (
              <p className="p-6 text-center text-sm text-slate-500">
                Suppression list is empty.
              </p>
            ) : (
              suppressions.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-slate-900">{s.email}</span>
                    <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                      {s.reason}
                    </span>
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

      {/* Inspect Modal */}
      {inspectingList && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4">
          <div className="max-h-[85vh] w-full overflow-hidden rounded-t-2xl bg-white shadow-xl sm:max-w-2xl sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h3 className="font-bold text-slate-900">{inspectingList.list.name}</h3>
                <p className="text-xs text-slate-500">
                  Showing up to 150 recipients ({inspectingList.list.totalCount} total)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectingList(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="max-h-[65vh] overflow-auto">
              <table className="min-w-full divide-y divide-slate-100 text-xs sm:text-sm">
                <thead className="sticky top-0 bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5">Email</th>
                    <th className="px-4 py-2.5">Name</th>
                    <th className="px-4 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {inspectingList.recipients.map((r, i) => (
                    <tr key={`${r.email}-${i}`}>
                      <td className="px-4 py-2 font-medium text-slate-800">{r.email}</td>
                      <td className="px-4 py-2 text-slate-600">{r.name || '—'}</td>
                      <td className="px-4 py-2">
                        {!r.isValid ? (
                          <span className="text-rose-600">Invalid</span>
                        ) : r.isSuppressed ? (
                          <span className="text-amber-700">Suppressed</span>
                        ) : (
                          <span className="text-emerald-700">Valid</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
