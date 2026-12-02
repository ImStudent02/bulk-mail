import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Mail,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import type {
  SenderDTO,
  SenderPresetId,
  SenderPresetInfo,
  SenderUpsertInput,
  SystemStatusDTO,
} from '../../../shared/types';
import { api } from '../api';

interface SendersViewProps {
  senders: SenderDTO[];
  presets: SenderPresetInfo[];
  systemStatus: SystemStatusDTO | null;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

const emptyForm = (presets: SenderPresetInfo[]): SenderUpsertInput => {
  const gmail = presets.find((p) => p.id === 'gmail');
  return {
    name: '',
    email: '',
    replyTo: '',
    providerPreset: 'gmail',
    smtpHost: gmail?.smtpHost ?? 'smtp.gmail.com',
    smtpPort: gmail?.smtpPort ?? 465,
    smtpSecure: gmail?.smtpSecure ?? true,
    smtpUser: '',
    smtpPass: '',
    dailyLimit: gmail?.defaultDailyLimit ?? 50,
    minDelaySec: 15,
    maxDelaySec: 45,
    enabled: true,
  };
};

export const SendersView: React.FC<SendersViewProps> = ({
  senders,
  presets,
  systemStatus,
  onRefresh,
  onToast,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<SenderUpsertInput>(() => emptyForm(presets));
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [modalTesting, setModalTesting] = useState(false);
  const [modalTestResult, setModalTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const selectedPreset = presets.find((p) => p.id === form.providerPreset);

  const openAdd = () => {
    setEditingId(null);
    setForm(emptyForm(presets));
    setModalTestResult(null);
    setModalOpen(true);
  };

  const openEdit = (s: SenderDTO) => {
    setEditingId(s.id);
    setForm({
      name: s.name,
      email: s.email,
      replyTo: s.replyTo,
      providerPreset: s.providerPreset,
      smtpHost: s.smtpHost,
      smtpPort: s.smtpPort,
      smtpSecure: s.smtpSecure,
      smtpUser: s.smtpUser,
      smtpPass: '',
      dailyLimit: s.dailyLimit,
      minDelaySec: s.minDelaySec,
      maxDelaySec: s.maxDelaySec,
      enabled: s.enabled,
    });
    setModalTestResult(null);
    setModalOpen(true);
  };

  const applyPreset = (presetId: SenderPresetId) => {
    const preset = presets.find((p) => p.id === presetId);
    setForm((prev) => ({
      ...prev,
      providerPreset: presetId,
      smtpHost: preset?.smtpHost ?? prev.smtpHost,
      smtpPort: preset?.smtpPort ?? prev.smtpPort,
      smtpSecure: preset?.smtpSecure ?? prev.smtpSecure,
      dailyLimit: preset?.defaultDailyLimit ?? prev.dailyLimit,
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingId) {
        const payload: Partial<SenderUpsertInput> = { ...form };
        if (!payload.smtpPass) delete payload.smtpPass;
        await api.updateSender(editingId, payload);
        onToast('Sender account updated.');
      } else {
        await api.createSender(form);
        onToast('Sender account added to pool.');
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleModalTest = async () => {
    setModalTesting(true);
    setModalTestResult(null);
    try {
      const res = await api.testSenderConnection({
        ...form,
        id: editingId ?? undefined,
      });
      setModalTestResult(res);
    } catch (err) {
      setModalTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Connection test failed',
      });
    } finally {
      setModalTesting(false);
    }
  };

  const handleToggleGlobal = async () => {
    try {
      const next = !systemStatus?.globalPaused;
      await api.setGlobalPause(next);
      onToast(next ? 'All sending paused globally.' : 'Global sending resumed.');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to toggle pause', 'error');
    }
  };

  const handleToggleSender = async (s: SenderDTO) => {
    try {
      await api.toggleSender(s.id, !s.enabled);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Toggle failed', 'error');
    }
  };

  const handleTestSender = async (s: SenderDTO) => {
    setTestingId(s.id);
    try {
      const res = await api.testSender(s.id);
      onToast(res.message, res.ok ? 'success' : 'error');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Test failed', 'error');
    } finally {
      setTestingId(null);
    }
  };

  const handleResetCounter = async (s: SenderDTO) => {
    try {
      await api.resetSenderCounter(s.id);
      onToast(`Daily counter reset for ${s.email}.`);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Reset failed', 'error');
    }
  };

  const handleDeleteSender = async (s: SenderDTO) => {
    if (!confirm(`Remove sender "${s.email}"?`)) return;
    try {
      await api.deleteSender(s.id);
      onToast(`Removed ${s.email}.`);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const statusBadge = (status: SenderDTO['status']) => {
    switch (status) {
      case 'sending':
        return 'bg-indigo-100 text-indigo-700 border-indigo-200';
      case 'idle':
        return 'bg-emerald-100 text-emerald-700 border-emerald-200';
      case 'limit_reached':
        return 'bg-amber-100 text-amber-800 border-amber-200';
      case 'error':
        return 'bg-rose-100 text-rose-700 border-rose-200';
      case 'paused':
      default:
        return 'bg-slate-100 text-slate-600 border-slate-200';
    }
  };

  return (
    <div className="space-y-5">
      {/* Control Panel Banner */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
              Sender Control Panel
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Add one or more SMTP accounts. Active senders rotate automatically with
              per-account daily limits & random delays.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleToggleGlobal}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
                systemStatus?.globalPaused
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
              }`}
            >
              {systemStatus?.globalPaused ? (
                <>
                  <Play className="h-4 w-4" /> Resume Global Sending
                </>
              ) : (
                <>
                  <Pause className="h-4 w-4" /> Emergency Pause All
                </>
              )}
            </button>
            <button
              type="button"
              onClick={openAdd}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
            >
              <Plus className="h-4 w-4" /> Add Sender Email
            </button>
          </div>
        </div>

        {/* Pool Metrics */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl bg-slate-50 p-3">
            <div className="text-xs font-medium text-slate-500">Total Senders</div>
            <div className="mt-0.5 text-lg font-bold text-slate-900">{senders.length}</div>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <div className="text-xs font-medium text-slate-500">Enabled Now</div>
            <div className="mt-0.5 text-lg font-bold text-emerald-700">
              {systemStatus?.enabledSenders ?? senders.filter((s) => s.enabled).length}
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <div className="text-xs font-medium text-slate-500">Sent Today</div>
            <div className="mt-0.5 text-lg font-bold text-indigo-700">
              {systemStatus?.totalSentToday ?? 0}
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <div className="text-xs font-medium text-slate-500">Active Daily Cap</div>
            <div className="mt-0.5 text-lg font-bold text-slate-900">
              {systemStatus?.totalDailyCapacity ?? 0}
            </div>
          </div>
        </div>

        {systemStatus?.globalPaused && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900">
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              <strong>Global Pause is ON.</strong> Background worker will hold all outgoing
              emails until resumed.
            </span>
          </div>
        )}
      </div>

      {/* Sender Cards */}
      {senders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <Mail className="mx-auto h-10 w-10 text-slate-400" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            No sender email accounts yet
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            Add Gmail (with App Password), Brevo Free SMTP (300/day), Outlook, or your own
            domain SMTP. You can add multiple senders to rotate automatically.
          </p>
          <button
            type="button"
            onClick={openAdd}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" /> Add First Sender
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {senders.map((s) => {
            const pct = Math.min(100, Math.round((s.sentToday / Math.max(1, s.dailyLimit)) * 100));
            return (
              <div
                key={s.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-base font-bold text-slate-900">
                          {s.name}
                        </h3>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-xs font-semibold capitalize ${statusBadge(s.status)}`}
                        >
                          {s.status.replace('_', ' ')}
                        </span>
                      </div>
                      <p className="truncate text-sm text-slate-600">{s.email}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {s.smtpHost}:{s.smtpPort} ({s.smtpSecure ? 'SSL' : 'STARTTLS'}) · Delay{' '}
                        {s.minDelaySec}s–{s.maxDelaySec}s
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleToggleSender(s)}
                      className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                        s.enabled
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                      }`}
                    >
                      {s.enabled ? 'Enabled' : 'Paused'}
                    </button>
                  </div>

                  {/* Daily Quota Progress */}
                  <div className="mt-4">
                    <div className="flex items-center justify-between text-xs font-medium text-slate-600">
                      <span>Daily Quota</span>
                      <span>
                        {s.sentToday} / {s.dailyLimit} sent today
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full transition-all ${
                          pct >= 100
                            ? 'bg-amber-500'
                            : pct >= 80
                              ? 'bg-indigo-500'
                              : 'bg-emerald-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  {s.lastError && (
                    <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span className="break-words">{s.lastError}</span>
                    </div>
                  )}
                </div>

                {/* Actions */}
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    disabled={testingId === s.id}
                    onClick={() => handleTestSender(s)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                  >
                    <Wifi className="h-3.5 w-3.5" />
                    {testingId === s.id ? 'Testing...' : 'Test SMTP'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(s)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Edit3 className="h-3.5 w-3.5" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleResetCounter(s)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Reset Quota
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSender(s)}
                    className="ml-auto inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
          <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:max-w-xl sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-lg font-bold text-slate-900">
                {editingId ? 'Edit Sender Account' : 'Add Sender Email Account'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="mt-4 space-y-4">
              {/* Presets */}
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Provider Preset
                </label>
                <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {presets.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyPreset(p.id)}
                      className={`rounded-xl border px-2.5 py-2 text-left text-xs font-semibold transition ${
                        form.providerPreset === p.id
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                {selectedPreset && (
                  <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    {selectedPreset.hint}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Display / Sender Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Ayush from MyStore"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    From Email Address
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="you@gmail.com"
                    value={form.email}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        email: e.target.value,
                        smtpUser: prev.smtpUser || e.target.value,
                      }))
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    SMTP Host
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="smtp.gmail.com"
                    value={form.smtpHost}
                    onChange={(e) => setForm({ ...form, smtpHost: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Port</label>
                  <input
                    type="number"
                    required
                    value={form.smtpPort}
                    onChange={(e) =>
                      setForm({ ...form, smtpPort: Number(e.target.value) || 587 })
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    SMTP Username
                  </label>
                  <input
                    type="text"
                    required
                    value={form.smtpUser}
                    onChange={(e) => setForm({ ...form, smtpUser: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    SMTP Password / App Password
                  </label>
                  <input
                    type="password"
                    required={!editingId}
                    placeholder={editingId ? 'Leave blank to keep existing' : '••••••••••••'}
                    value={form.smtpPass ?? ''}
                    onChange={(e) => setForm({ ...form, smtpPass: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Daily Send Cap
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={form.dailyLimit}
                    onChange={(e) =>
                      setForm({ ...form, dailyLimit: Number(e.target.value) || 50 })
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Min Delay (sec)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={3600}
                    value={form.minDelaySec}
                    onChange={(e) =>
                      setForm({ ...form, minDelaySec: Number(e.target.value) || 15 })
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Max Delay (sec)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={3600}
                    value={form.maxDelaySec}
                    onChange={(e) =>
                      setForm({ ...form, maxDelaySec: Number(e.target.value) || 45 })
                    }
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    checked={form.smtpSecure}
                    onChange={(e) => setForm({ ...form, smtpSecure: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                  />
                  Use SSL/TLS (port 465)
                </label>
                <div className="flex-1">
                  <input
                    type="email"
                    placeholder="Optional Reply-To email"
                    value={form.replyTo ?? ''}
                    onChange={(e) => setForm({ ...form, replyTo: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              {modalTestResult && (
                <div
                  className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                    modalTestResult.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                  }`}
                >
                  {modalTestResult.ok ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  ) : (
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  )}
                  <span>{modalTestResult.message}</span>
                </div>
              )}

              <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:justify-between">
                <button
                  type="button"
                  disabled={modalTesting}
                  onClick={handleModalTest}
                  className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Wifi className="h-4 w-4" />
                  {modalTesting ? 'Testing Connection...' : 'Test Connection'}
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="min-h-[40px] flex-1 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 sm:flex-none"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[40px] flex-1 rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 sm:flex-none"
                  >
                    {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Add Sender'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
