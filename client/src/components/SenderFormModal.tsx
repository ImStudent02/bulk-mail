import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Wifi,
  X,
} from 'lucide-react';
import type {
  SenderDTO,
  SenderPresetId,
  SenderPresetInfo,
  SenderUpsertInput,
} from '../../../shared/types';
import { api } from '../api';

interface SenderFormModalProps {
  open: boolean;
  editingSender: SenderDTO | null;
  presets: SenderPresetInfo[];
  onClose: () => void;
  onSaved: (sender: SenderDTO) => Promise<void> | void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

const buildInitialForm = (
  presets: SenderPresetInfo[],
  editingSender: SenderDTO | null
): SenderUpsertInput => {
  if (editingSender) {
    return {
      name: editingSender.name,
      email: editingSender.email,
      replyTo: editingSender.replyTo,
      providerPreset: editingSender.providerPreset,
      smtpHost: editingSender.smtpHost,
      smtpPort: editingSender.smtpPort,
      smtpSecure: editingSender.smtpSecure,
      smtpUser: editingSender.smtpUser,
      smtpPass: '',
      dailyLimit: editingSender.dailyLimit,
      warmupEnabled: editingSender.warmupEnabled,
      warmupBaseLimit: editingSender.warmupBaseLimit,
      warmupDailyIncrement: editingSender.warmupDailyIncrement,
      imapHost: editingSender.imapHost,
      imapPort: editingSender.imapPort,
      imapSecure: editingSender.imapSecure,
      minDelaySec: editingSender.minDelaySec,
      maxDelaySec: editingSender.maxDelaySec,
      enabled: editingSender.enabled,
    };
  }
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
    warmupEnabled: false,
    warmupBaseLimit: 10,
    warmupDailyIncrement: 5,
    imapHost: gmail?.imapHost ?? 'imap.gmail.com',
    imapPort: gmail?.imapPort ?? 993,
    imapSecure: gmail?.imapSecure ?? true,
    minDelaySec: 15,
    maxDelaySec: 45,
    enabled: true,
  };
};

export const SenderFormModal: React.FC<SenderFormModalProps> = ({
  open,
  editingSender,
  presets,
  onClose,
  onSaved,
  onToast,
}) => {
  const [form, setForm] = useState<SenderUpsertInput>(() =>
    buildInitialForm(presets, editingSender)
  );
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const initKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      initKeyRef.current = null;
      return;
    }
    const key = `${editingSender?.id ?? 'new'}`;
    if (initKeyRef.current === key) {
      return;
    }
    initKeyRef.current = key;
    const initial = buildInitialForm(presets, editingSender);
    setForm(initial);
    setShowAdvanced(initial.providerPreset === 'custom');
    setTestResult(null);
  }, [open, editingSender, presets]);

  if (!open) return null;

  const selectedPreset = presets.find((p) => p.id === form.providerPreset);

  const applyPreset = (presetId: SenderPresetId) => {
    const preset = presets.find((p) => p.id === presetId);
    setForm((prev) => ({
      ...prev,
      providerPreset: presetId,
      smtpHost: preset?.smtpHost ?? prev.smtpHost,
      smtpPort: preset?.smtpPort ?? prev.smtpPort,
      smtpSecure: preset?.smtpSecure ?? prev.smtpSecure,
      imapHost: preset?.imapHost ?? prev.imapHost,
      imapPort: preset?.imapPort ?? prev.imapPort,
      imapSecure: preset?.imapSecure ?? prev.imapSecure,
      dailyLimit: preset?.defaultDailyLimit ?? prev.dailyLimit,
    }));
    if (presetId === 'custom') {
      setShowAdvanced(true);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testSenderConnection({
        ...form,
        smtpUser: form.smtpUser || form.email,
        id: editingSender?.id,
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Connection test failed',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: SenderUpsertInput = {
        ...form,
        name: form.name.trim() || form.email.trim(),
        smtpUser: (form.smtpUser || form.email).trim(),
      };
      let saved: SenderDTO;
      if (editingSender) {
        const updatePayload: Partial<SenderUpsertInput> = { ...payload };
        if (!updatePayload.smtpPass) delete updatePayload.smtpPass;
        const updated = await api.updateSender(editingSender.id, updatePayload);
        saved = updated;
        onToast(`Updated "${saved.email}".`);
      } else {
        saved = await api.createSender(payload);
        onToast(`Added From email "${saved.email}".`);
      }
      await onSaved(saved);
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save sender', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4">
      <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:max-w-lg sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {editingSender ? 'Edit From Email' : 'Add From Email'}
            </h2>
            <p className="text-xs text-slate-500">
              Connect an email account to send campaigns from.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-4 space-y-4">
          {/* Step 1: Simple Email Provider Picker */}
          <div>
            <label className="block text-xs font-semibold text-slate-700">
              1. Pick Email Service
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
                  {p.label.split(' (')[0]}
                </button>
              ))}
            </div>
            {selectedPreset && (
              <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
                {selectedPreset.hint}
              </p>
            )}
          </div>

          {/* Step 2: Essential Fields Only */}
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  From Email Address
                </label>
                <input
                  type="email"
                  required
                  placeholder="you@gmail.com"
                  value={form.email}
                  onChange={(e) => {
                    const val = e.target.value;
                    setForm((prev) => ({
                      ...prev,
                      email: val,
                      smtpUser:
                        !prev.smtpUser || prev.smtpUser === prev.email
                          ? val
                          : prev.smtpUser,
                    }));
                  }}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Your Name (shown to receiver)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Ayush from MyStore"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  {form.providerPreset === 'gmail'
                    ? 'Gmail App Password'
                    : 'Password / SMTP Key'}
                </label>
                <input
                  type="password"
                  required={!editingSender}
                  placeholder={
                    editingSender ? 'Leave blank to keep saved' : 'Paste password or key'
                  }
                  value={form.smtpPass ?? ''}
                  onChange={(e) => setForm({ ...form, smtpPass: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Safe Daily Limit
                </label>
                <div className="mt-1 flex items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={form.dailyLimit}
                    onChange={(e) =>
                      setForm({ ...form, dailyLimit: Number(e.target.value) || 50 })
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  />
                  <span className="shrink-0 text-xs text-slate-500">/day</span>
                </div>
              </div>
            </div>

            {/* Gradual Sender Warmup */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <input
                  type="checkbox"
                  checked={Boolean(form.warmupEnabled)}
                  onChange={(e) => setForm({ ...form, warmupEnabled: e.target.checked })}
                  className="h-4 w-4 rounded text-indigo-600"
                />
                Gradual Warmup (start slow and increase daily up to {form.dailyLimit}/day)
              </label>
              {form.warmupEnabled && (
                <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600">
                      Day 1 Start Limit
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={form.dailyLimit}
                      value={form.warmupBaseLimit ?? 10}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          warmupBaseLimit: Number(e.target.value) || 10,
                        })
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600">
                      Daily Increase (+/day)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={form.warmupDailyIncrement ?? 5}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          warmupDailyIncrement: Number(e.target.value) || 5,
                        })
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Collapsible Advanced SMTP & IMAP Settings */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-slate-700"
            >
              <span>
                Advanced SMTP, IMAP & Speed{' '}
                <span className="font-normal text-slate-500">
                  ({form.smtpHost || 'custom'}:{form.smtpPort} · {form.minDelaySec}–
                  {form.maxDelaySec}s delay)
                </span>
              </span>
              {showAdvanced ? (
                <ChevronUp className="h-4 w-4 text-slate-500" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-500" />
              )}
            </button>

            {showAdvanced && (
              <div className="space-y-3 border-t border-slate-200 p-3.5">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600">
                      SMTP Server Host
                    </label>
                    <input
                      type="text"
                      required
                      value={form.smtpHost}
                      onChange={(e) => setForm({ ...form, smtpHost: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600">
                      Port
                    </label>
                    <input
                      type="number"
                      required
                      value={form.smtpPort}
                      onChange={(e) =>
                        setForm({ ...form, smtpPort: Number(e.target.value) || 587 })
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600">
                      SMTP Login Username
                    </label>
                    <input
                      type="text"
                      value={form.smtpUser}
                      onChange={(e) => setForm({ ...form, smtpUser: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600">
                      Reply-To Email (optional)
                    </label>
                    <input
                      type="email"
                      placeholder="replies@yourdomain.com"
                      value={form.replyTo ?? ''}
                      onChange={(e) => setForm({ ...form, replyTo: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600">
                      Min Gap (sec)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={form.minDelaySec}
                      onChange={(e) =>
                        setForm({ ...form, minDelaySec: Number(e.target.value) || 15 })
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600">
                      Max Gap (sec)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={form.maxDelaySec}
                      onChange={(e) =>
                        setForm({ ...form, maxDelaySec: Number(e.target.value) || 45 })
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <label className="col-span-2 flex items-center gap-2 pt-4 text-xs text-slate-700 sm:col-span-1">
                    <input
                      type="checkbox"
                      checked={form.smtpSecure}
                      onChange={(e) => setForm({ ...form, smtpSecure: e.target.checked })}
                      className="h-4 w-4 rounded text-indigo-600"
                    />
                    SSL (465)
                  </label>
                </div>

                {/* Optional IMAP Settings for Bounce / Reply Sync */}
                <div className="border-t border-slate-200 pt-2.5">
                  <div className="mb-1.5 text-[11px] font-semibold text-slate-600">
                    Optional IMAP (for Sync Bounces & Unsubscribe Replies)
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      placeholder="IMAP host (e.g. imap.gmail.com)"
                      value={form.imapHost ?? ''}
                      onChange={(e) => setForm({ ...form, imapHost: e.target.value })}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        value={form.imapPort ?? 993}
                        onChange={(e) =>
                          setForm({ ...form, imapPort: Number(e.target.value) || 993 })
                        }
                        className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                      />
                      <label className="flex items-center gap-1 text-[11px] text-slate-700">
                        <input
                          type="checkbox"
                          checked={form.imapSecure !== false}
                          onChange={(e) =>
                            setForm({ ...form, imapSecure: e.target.checked })
                          }
                        />
                        TLS
                      </label>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {testResult && (
            <div
              className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                testResult.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-800'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span>{testResult.message}</span>
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:justify-between">
            <button
              type="button"
              disabled={testing}
              onClick={handleTest}
              className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Wifi className="h-4 w-4" />
              {testing ? 'Checking...' : 'Test Login'}
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] flex-1 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 sm:flex-none"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[40px] flex-1 rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 sm:flex-none"
              >
                {saving ? 'Saving...' : editingSender ? 'Save Changes' : 'Save From Email'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
