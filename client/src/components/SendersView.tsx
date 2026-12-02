import React, { useMemo, useState } from 'react';
import {
  Edit3,
  Inbox,
  Mail,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wifi,
} from 'lucide-react';
import type {
  DnsCheckResult,
  SenderDTO,
  SenderPresetInfo,
  SystemStatusDTO,
} from '../../../shared/types';
import { api } from '../api';
import { SenderFormModal } from './SenderFormModal';

interface SendersViewProps {
  senders: SenderDTO[];
  presets: SenderPresetInfo[];
  systemStatus: SystemStatusDTO | null;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export const SendersView: React.FC<SendersViewProps> = ({
  senders,
  presets,
  systemStatus,
  onRefresh,
  onToast,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingSender, setEditingSender] = useState<SenderDTO | null>(null);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [dnsCheckingId, setDnsCheckingId] = useState<number | null>(null);
  const [dnsResults, setDnsResults] = useState<Record<number, DnsCheckResult>>({});
  const [syncingImapId, setSyncingImapId] = useState<number | null>(null);

  const presetLabels = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of presets) {
      map.set(p.id, p.label.split(' (')[0]);
    }
    return map;
  }, [presets]);

  const openAdd = () => {
    setEditingSender(null);
    setModalOpen(true);
  };

  const openEdit = (s: SenderDTO) => {
    setEditingSender(s);
    setModalOpen(true);
  };

  const handleToggleGlobal = async () => {
    try {
      const next = !systemStatus?.globalPaused;
      await api.setGlobalPause(next);
      onToast(next ? 'All sending paused.' : 'Sending resumed.');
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
    if (!confirm(`Remove From email "${s.email}"?`)) return;
    try {
      await api.deleteSender(s.id);
      onToast(`Removed ${s.email}.`);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const handleDnsCheck = async (s: SenderDTO) => {
    setDnsCheckingId(s.id);
    try {
      const res = await api.checkSenderDns(s.id);
      setDnsResults((prev) => ({ ...prev, [s.id]: res }));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'DNS check failed', 'error');
    } finally {
      setDnsCheckingId(null);
    }
  };

  const handleSyncImap = async (s: SenderDTO) => {
    setSyncingImapId(s.id);
    try {
      const res = await api.syncSenderImap(s.id);
      onToast(res.message, res.ok ? 'success' : 'error');
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'IMAP sync failed', 'error');
    } finally {
      setSyncingImapId(null);
    }
  };

  const friendlyStatus = (status: SenderDTO['status']) => {
    switch (status) {
      case 'sending':
        return { label: 'Sending now', cls: 'bg-indigo-100 text-indigo-700 border-indigo-200' };
      case 'idle':
        return { label: 'Ready', cls: 'bg-emerald-100 text-emerald-700 border-emerald-200' };
      case 'limit_reached':
        return { label: 'Daily cap reached', cls: 'bg-amber-100 text-amber-800 border-amber-200' };
      case 'error':
        return { label: 'Needs check', cls: 'bg-rose-100 text-rose-700 border-rose-200' };
      case 'paused':
      default:
        return { label: 'Paused', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-lg font-bold text-slate-900 sm:text-xl">
              From Accounts (Sender Control Panel)
            </h1>
            <p className="mt-0.5 text-sm text-slate-600">
              Connect one or more emails to send campaigns from. Active accounts rotate automatically.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {senders.length > 0 && (
              <button
                type="button"
                onClick={handleToggleGlobal}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition ${
                  systemStatus?.globalPaused
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                }`}
              >
                {systemStatus?.globalPaused ? (
                  <>
                    <Play className="h-4 w-4" /> Resume All
                  </>
                ) : (
                  <>
                    <Pause className="h-4 w-4" /> Pause All
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={openAdd}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
            >
              <Plus className="h-4 w-4" /> Add From Email
            </button>
          </div>
        </div>

        {systemStatus?.globalPaused && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900">
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              <strong>All sending is paused.</strong> Click <strong>Resume All</strong> when ready.
            </span>
          </div>
        )}
      </div>

      {senders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <Mail className="mx-auto h-10 w-10 text-indigo-500" />
          <h2 className="mt-3 text-base font-bold text-slate-900">
            Add your first From email account
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            Just pick Gmail, Outlook, Brevo, or Custom SMTP, enter your email and App Password, and you&apos;re ready to send.
          </p>
          <button
            type="button"
            onClick={openAdd}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" /> Add From Email
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {senders.map((s) => {
            const cap = Math.max(1, s.effectiveDailyLimit || s.dailyLimit);
            const pct = Math.min(100, Math.round((s.sentToday / cap) * 100));
            const badge = friendlyStatus(s.status);
            const dns = dnsResults[s.id];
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
                          className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                      <p className="truncate text-sm text-slate-700">{s.email}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {presetLabels.get(s.providerPreset) ?? s.providerPreset} ·{' '}
                        {s.minDelaySec}s–{s.maxDelaySec}s gap between emails
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleToggleSender(s)}
                      className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                        s.enabled
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                      }`}
                    >
                      {s.enabled ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  <div className="mt-4">
                    <div className="flex items-center justify-between text-xs font-medium text-slate-600">
                      <span>
                        Today&apos;s sends
                        {s.warmupEnabled && (
                          <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                            Warmup ({cap}/day → {s.dailyLimit})
                          </span>
                        )}
                      </span>
                      <span>
                        {s.sentToday} / {cap}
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

                  {dns && (
                    <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] ${
                            dns.mxOk ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          MX {dns.mxOk ? '✓' : '✕'}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] ${
                            dns.spfOk ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          SPF {dns.spfOk ? '✓' : 'Missing'}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] ${
                            dns.dmarcOk ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          DMARC {dns.dmarcOk ? '✓' : 'Missing'}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-600">{dns.summary}</p>
                    </div>
                  )}

                  {s.lastError && (
                    <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                      {s.lastError}
                    </p>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    disabled={testingId === s.id}
                    onClick={() => handleTestSender(s)}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                  >
                    <Wifi className="h-3.5 w-3.5" />
                    {testingId === s.id ? 'Testing...' : 'Test'}
                  </button>
                  <button
                    type="button"
                    disabled={dnsCheckingId === s.id}
                    onClick={() => void handleDnsCheck(s)}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                  >
                    <ShieldCheck className="h-3.5 w-3.5 text-indigo-600" />
                    {dnsCheckingId === s.id ? 'Checking...' : 'Check DNS'}
                  </button>
                  {s.imapHost && (
                    <button
                      type="button"
                      disabled={syncingImapId === s.id}
                      onClick={() => void handleSyncImap(s)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                    >
                      <Inbox className="h-3.5 w-3.5 text-indigo-600" />
                      {syncingImapId === s.id ? 'Syncing...' : 'Sync Bounces'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEdit(s)}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Edit3 className="h-3.5 w-3.5" /> Edit
                  </button>
                  {s.sentToday > 0 && (
                    <button
                      type="button"
                      onClick={() => handleResetCounter(s)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <RefreshCw className="h-3.5 w-3.5" /> Reset Count
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDeleteSender(s)}
                    className="ml-auto inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <SenderFormModal
        open={modalOpen}
        editingSender={editingSender}
        presets={presets}
        onClose={() => setModalOpen(false)}
        onToast={onToast}
        onSaved={() => onRefresh()}
      />
    </div>
  );
};
