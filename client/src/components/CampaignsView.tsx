import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Copy,
  Edit3,
  ListChecks,
  Paperclip,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CampaignDTO,
  CampaignJobDTO,
  SenderDTO,
  SystemStatusDTO,
} from '../../../shared/types';
import { api } from '../api';

interface CampaignsViewProps {
  campaigns: CampaignDTO[];
  senders: SenderDTO[];
  systemStatus: SystemStatusDTO | null;
  onRefresh: () => Promise<void>;
  onGoCompose: () => void;
  onEditCampaign: (c: CampaignDTO) => void;
  onCloneCampaign: (c: CampaignDTO) => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

export const CampaignsView: React.FC<CampaignsViewProps> = ({
  campaigns,
  senders,
  systemStatus,
  onRefresh,
  onGoCompose,
  onEditCampaign,
  onCloneCampaign,
  onToast,
}) => {
  const [selectedCampaignId, setSelectedCampaignId] = useState<number | null>(null);
  const [jobs, setJobs] = useState<CampaignJobDTO[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(false);

  const selectedCampaign = useMemo(
    () => campaigns.find((c) => c.id === selectedCampaignId) ?? null,
    [campaigns, selectedCampaignId]
  );

  const loadJobs = async (campaignId: number) => {
    setLoadingJobs(true);
    try {
      const list = await api.getCampaignJobs(campaignId);
      setJobs(list);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load logs', 'error');
    } finally {
      setLoadingJobs(false);
    }
  };

  useEffect(() => {
    if (!selectedCampaignId) return;
    void loadJobs(selectedCampaignId);
  }, [campaigns, selectedCampaignId]);

  const handleAction = async (
    action: 'start' | 'pause' | 'resume' | 'stop' | 'retry',
    c: CampaignDTO
  ) => {
    try {
      if (action === 'start') await api.startCampaign(c.id);
      if (action === 'pause') await api.pauseCampaign(c.id);
      if (action === 'resume') await api.resumeCampaign(c.id);
      if (action === 'stop') await api.stopCampaign(c.id);
      if (action === 'retry') await api.retryFailedCampaign(c.id);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Action failed', 'error');
    }
  };

  const handleDelete = async (c: CampaignDTO) => {
    if (!confirm(`Delete campaign "${c.name}" and its logs?`)) return;
    try {
      await api.deleteCampaign(c.id);
      if (selectedCampaignId === c.id) setSelectedCampaignId(null);
      await onRefresh();
      onToast('Campaign deleted.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  const statusPill = (status: CampaignDTO['status']) => {
    switch (status) {
      case 'running':
        return 'bg-indigo-100 text-indigo-700 border-indigo-200';
      case 'completed':
        return 'bg-emerald-100 text-emerald-700 border-emerald-200';
      case 'paused':
        return 'bg-amber-100 text-amber-800 border-amber-200';
      case 'stopped':
        return 'bg-rose-100 text-rose-700 border-rose-200';
      case 'draft':
      default:
        return 'bg-slate-100 text-slate-600 border-slate-200';
    }
  };

  const describeFromSenders = (senderIds: number[]) => {
    if (senderIds.length === 0) {
      return `All active senders (${senders.filter((s) => s.enabled).length})`;
    }
    const matched = senderIds
      .map((id) => senders.find((s) => s.id === id)?.email ?? `Sender #${id}`);
    if (matched.length === 1) return matched[0];
    return `${matched.length} senders (${matched.slice(0, 2).join(', ')}${matched.length > 2 ? '…' : ''})`;
  };

  return (
    <div className="space-y-5">
      {/* Overview Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-semibold text-slate-500">Active Campaigns</div>
          <div className="mt-1 text-2xl font-bold text-indigo-700">
            {systemStatus?.activeCampaigns ?? 0}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-semibold text-slate-500">Sent Today</div>
          <div className="mt-1 text-2xl font-bold text-slate-900">
            {systemStatus?.totalSentToday ?? 0}
            <span className="text-sm font-normal text-slate-500">
              {' '}
              / {systemStatus?.totalDailyCapacity ?? 0}
            </span>
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-semibold text-slate-500">Enabled Senders</div>
          <div className="mt-1 text-2xl font-bold text-emerald-700">
            {systemStatus?.enabledSenders ?? 0}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-semibold text-slate-500">Worker Engine</div>
          <div className="mt-1 flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                systemStatus?.globalPaused
                  ? 'bg-amber-500'
                  : systemStatus?.workerRunning
                    ? 'bg-emerald-500'
                    : 'bg-slate-400'
              }`}
            />
            {systemStatus?.globalPaused
              ? 'Global Paused'
              : systemStatus?.workerRunning
                ? 'Active'
                : 'Idle'}
          </div>
        </div>
      </div>

      {/* Campaign List Header */}
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-bold text-slate-900 sm:text-xl">Campaigns</h1>
        <button
          type="button"
          onClick={onGoCompose}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700"
        >
          <Plus className="h-4 w-4" /> New Campaign
        </button>
      </div>

      {campaigns.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <Activity className="mx-auto h-10 w-10 text-slate-400" />
          <h2 className="mt-3 text-base font-bold text-slate-900">
            No campaigns created yet
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            Head to the 50-50 Composer to upload an Excel/CSV email list and write or
            upload your announcement email body.
          </p>
          <button
            type="button"
            onClick={onGoCompose}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" /> Create First Campaign
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {campaigns.map((c) => {
            const doneCount = c.sentCount + c.failedCount + c.skippedCount;
            const pct = Math.min(
              100,
              Math.round((doneCount / Math.max(1, c.totalJobs)) * 100)
            );
            const describeFromSenders = (senderIds: number[]) => {
    if (senderIds.length === 0) {
      return `All active senders (${senders.filter((s) => s.enabled).length})`;
    }
    const matched = senderIds
      .map((id) => senders.find((s) => s.id === id)?.email ?? `Sender #${id}`);
    if (matched.length === 1) return matched[0];
    return `${matched.length} senders (${matched.slice(0, 2).join(', ')}${matched.length > 2 ? '…' : ''})`;
  };

  return (
              <div
                key={c.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">{c.name}</h3>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${statusPill(c.status)}`}
                      >
                        {c.status}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                        AI: {c.aiMode}
                      </span>
                      {c.attachments.length > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                          <Paperclip className="h-3 w-3" />
                          {c.attachments.length} file{c.attachments.length === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 truncate text-xs text-slate-500">
                      <strong>From:</strong> {describeFromSenders(c.senderIds)} →{' '}
                      <strong>To:</strong> {c.listName} · <strong>Subject:</strong>{' '}
                      {c.subjectTemplate}
                    </p>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2">
                    {c.status === 'draft' && (
                      <button
                        type="button"
                        onClick={() => handleAction('start', c)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                      >
                        <Play className="h-3.5 w-3.5" /> Start
                      </button>
                    )}
                    {c.status === 'running' && (
                      <button
                        type="button"
                        onClick={() => handleAction('pause', c)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        <Pause className="h-3.5 w-3.5" /> Pause
                      </button>
                    )}
                    {c.status === 'paused' && (
                      <button
                        type="button"
                        onClick={() => handleAction('resume', c)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <Play className="h-3.5 w-3.5" /> Resume
                      </button>
                    )}
                    {(c.status === 'running' || c.status === 'paused') && (
                      <button
                        type="button"
                        onClick={() => handleAction('stop', c)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                      >
                        <Square className="h-3.5 w-3.5" /> Stop
                      </button>
                    )}
                    {c.failedCount > 0 && (
                      <button
                        type="button"
                        onClick={() => handleAction('retry', c)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Retry Failed ({c.failedCount})
                      </button>
                    )}
                    {(c.status === 'draft' || c.status === 'paused') && (
                      <button
                        type="button"
                        onClick={() => onEditCampaign(c)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                      >
                        <Edit3 className="h-3.5 w-3.5" /> Edit
                      </button>
                    )}
                    {(c.status === 'completed' || c.status === 'stopped') && (
                      <button
                        type="button"
                        onClick={() => onCloneCampaign(c)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Copy className="h-3.5 w-3.5" /> Reuse
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCampaignId(c.id);
                        void loadJobs(c.id);
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <ListChecks className="h-3.5 w-3.5" /> Logs
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(c)}
                      className="inline-flex min-h-[36px] items-center rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Progress Bar & Breakdown */}
                <div className="mt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-slate-600">
                    <span>
                      Progress: {doneCount} / {c.totalJobs} ({pct}%)
                    </span>
                    <div className="flex flex-wrap gap-3">
                      <span className="text-emerald-700">Sent: {c.sentCount}</span>
                      <span className="text-indigo-700">Pending: {c.pendingCount}</span>
                      <span className="text-rose-600">Failed: {c.failedCount}</span>
                      <span className="text-slate-500">Skipped: {c.skippedCount}</span>
                    </div>
                  </div>
                  <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full transition-all ${
                        c.status === 'completed'
                          ? 'bg-emerald-500'
                          : c.status === 'paused'
                            ? 'bg-amber-500'
                            : 'bg-indigo-600'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Campaign Job Log Modal */}
      {selectedCampaign && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4">
          <div className="max-h-[88vh] w-full overflow-hidden rounded-t-2xl bg-white shadow-xl sm:max-w-4xl sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <h3 className="font-bold text-slate-900">
                  Delivery Logs — {selectedCampaign.name}
                </h3>
                <p className="text-xs text-slate-500">
                  Sent: {selectedCampaign.sentCount} · Pending:{' '}
                  {selectedCampaign.pendingCount} · Failed: {selectedCampaign.failedCount}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCampaignId(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="max-h-[70vh] overflow-auto">
              {loadingJobs && jobs.length === 0 ? (
                <p className="p-8 text-center text-sm text-slate-500">Loading logs...</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {jobs.map((j) => (
                    <div key={j.id} className="space-y-1 px-5 py-3 text-xs sm:text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {j.status === 'sent' && (
                            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          )}
                          <span className="font-semibold text-slate-900">
                            {j.recipientEmail}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold uppercase text-slate-700">
                            {j.status}
                          </span>
                        </div>
                        <span className="text-xs text-slate-500">
                          {j.senderEmail ? `via ${j.senderEmail}` : ''}
                          {j.aiUsed ? ` · ${j.aiUsed}` : ''}
                        </span>
                      </div>
                      {j.finalSubject && (
                        <p className="text-xs font-medium text-slate-700">
                          Subject: {j.finalSubject}
                        </p>
                      )}
                      {j.finalBodyPreview && (
                        <p className="line-clamp-2 text-xs text-slate-500">
                          {j.finalBodyPreview}
                        </p>
                      )}
                      {j.errorMessage && (
                        <p className="text-xs text-rose-600">Error: {j.errorMessage}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
