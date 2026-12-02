import path from 'node:path';
import { prepareEmailContent } from '../ai/providers';
import { AppDatabase, InternalSenderRecord } from '../db';
import { resolveAttachmentFiles } from '../mailer/attachments';
import { MailTransport } from '../mailer/smtpMailer';

function randomDelayBetween(minSec: number, maxSec: number): number {
  const min = Math.max(1, minSec);
  const max = Math.max(min, maxSec);
  return Math.floor(min + Math.random() * (max - min + 1));
}

function isPermanentRecipientError(message: string): boolean {
  return /\b(550|551|553|5\.1\.1|user unknown|no such user|mailbox unavailable|invalid address)\b/i.test(
    message
  );
}

function parseMinutes(hhmm: string | null): number | null {
  if (!hhmm) return null;
  const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export function isWithinSendWindow(
  start: string | null,
  end: string | null,
  now: Date = new Date()
): boolean {
  const startMin = parseMinutes(start);
  const endMin = parseMinutes(end);
  if (startMin === null || endMin === null || startMin === endMin) {
    return true;
  }
  const currentMin = now.getHours() * 60 + now.getMinutes();
  if (startMin < endMin) {
    return currentMin >= startMin && currentMin <= endMin;
  }
  // Overnight window (e.g. 22:00 to 06:00)
  return currentMin >= startMin || currentMin <= endMin;
}

export class CampaignWorker {
  private timer: NodeJS.Timeout | null = null;
  private currentTickPromise: Promise<boolean> | null = null;
  private running = false;

  constructor(
    private readonly db: AppDatabase,
    private readonly transport: MailTransport,
    private readonly getUnsubscribeBaseUrl?: () => string | undefined,
    private readonly pollIntervalMs = 2000,
    private readonly uploadsDir = path.resolve(process.cwd(), 'uploads')
  ) {}

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.pollIntervalMs);
  }

  public stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public isRunning(): boolean {
    return this.running;
  }

  public pickNextSender(allowedSenderIds: number[]): InternalSenderRecord | null {
    const all = this.db.listInternalSenders();
    const now = Date.now();
    const allowSet = allowedSenderIds.length > 0 ? new Set(allowedSenderIds) : null;

    const candidates = all.filter((s) => {
      if (!s.enabled) return false;
      if (allowSet && !allowSet.has(s.id)) return false;
      if (s.sentToday >= s.effectiveDailyLimit) return false;
      if (s.cooldownUntil && Date.parse(s.cooldownUntil) > now) return false;
      return true;
    });

    if (candidates.length === 0) return null;

    // Fair rotation: prefer senders that haven't sent recently (oldest lastSentAt first)
    candidates.sort((a, b) => {
      const aTime = a.lastSentAt ? Date.parse(a.lastSentAt) : 0;
      const bTime = b.lastSentAt ? Date.parse(b.lastSentAt) : 0;
      if (aTime !== bTime) return aTime - bTime;
      return a.sentToday - b.sentToday;
    });

    return candidates[0];
  }

  public async waitForIdle(): Promise<void> {
    if (this.currentTickPromise) {
      await this.currentTickPromise;
    }
  }

  public tick(): Promise<boolean> {
    if (this.currentTickPromise) {
      return Promise.resolve(false);
    }
    if (this.db.isGlobalPaused()) {
      return Promise.resolve(false);
    }

    const promise = this.runTick().finally(() => {
      if (this.currentTickPromise === promise) {
        this.currentTickPromise = null;
      }
    });
    this.currentTickPromise = promise;
    return promise;
  }

  private async runTick(): Promise<boolean> {
    let processedAny = false;

    this.db.promoteDueScheduledCampaigns();

    const runningCampaigns = this.db.getRunningCampaigns();
    if (runningCampaigns.length === 0) return false;

    const aiConfig = this.db.getInternalAIConfig();

    for (const campaign of runningCampaigns) {
      if (this.db.isGlobalPaused()) break;

      if (!isWithinSendWindow(campaign.sendWindowStart, campaign.sendWindowEnd)) {
        continue;
      }

      // Re-check progress in case all jobs are already done
      this.db.recomputeCampaignProgress(campaign.id);
      const fresh = this.db.getCampaign(campaign.id);
      if (!fresh || fresh.status !== 'running') continue;

      const sender = this.pickNextSender(campaign.senderIds);
      if (!sender) {
        continue;
      }

      const job = this.db.claimNextPendingJob(campaign.id);
      if (!job) {
        this.db.recomputeCampaignProgress(campaign.id);
        continue;
      }

      processedAny = true;

      // Check suppression list dynamically before sending
      if (this.db.isSuppressed(job.recipientEmail)) {
        this.db.completeJobFailure({
          jobId: job.id,
          campaignId: campaign.id,
          status: 'skipped',
          errorMessage: 'Suppressed / unsubscribed before send',
        });
        continue;
      }

      // Duplicate cooldown protection across campaigns
      if (
        campaign.dedupeDays > 0 &&
        this.db.wasRecipientEmailedRecently(
          job.recipientEmail,
          campaign.dedupeDays,
          campaign.id
        )
      ) {
        this.db.completeJobFailure({
          jobId: job.id,
          campaignId: campaign.id,
          status: 'skipped',
          errorMessage: `Cooldown: already emailed within ${campaign.dedupeDays} day(s)`,
        });
        continue;
      }

      this.db.markSenderSending(sender.id);

      try {
        const baseUrl = this.getUnsubscribeBaseUrl?.();
        const prepared = await prepareEmailContent({
          subjectTemplate: campaign.subjectTemplate,
          bodyHtmlTemplate: campaign.bodyHtmlTemplate,
          bodyTextTemplate: campaign.bodyTextTemplate,
          variables: job.variables,
          recipientEmail: job.recipientEmail,
          protectedTokens: campaign.protectedTokens,
          variants: campaign.variants,
          aiMode: campaign.aiMode,
          aiConfig,
          includeUnsubscribe: campaign.includeUnsubscribe,
          unsubscribeBaseUrl: baseUrl,
        });

        const unsubUrl =
          campaign.includeUnsubscribe && baseUrl
            ? `${baseUrl.replace(/\/$/, '')}/api/unsubscribe?email=${encodeURIComponent(job.recipientEmail)}`
            : undefined;

        const attachments = resolveAttachmentFiles(campaign.attachments, this.uploadsDir);

        await this.transport.send(sender, {
          to: job.recipientEmail,
          subject: prepared.subject,
          text: prepared.bodyText,
          html: prepared.bodyHtml,
          unsubscribeUrl: unsubUrl,
          attachments,
        });

        const delaySec = randomDelayBetween(sender.minDelaySec, sender.maxDelaySec);
        this.db.recordSenderSuccess(sender.id, delaySec);
        this.db.completeJobSuccess({
          jobId: job.id,
          campaignId: campaign.id,
          senderId: sender.id,
          senderEmail: sender.email,
          finalSubject: prepared.subject,
          finalBodyPreview: prepared.bodyText,
          aiUsed: prepared.providerLabel,
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);

        if (isPermanentRecipientError(errMsg)) {
          const delaySec = randomDelayBetween(sender.minDelaySec, sender.maxDelaySec);
          this.db.recordSenderSuccess(sender.id, delaySec);
          this.db.completeJobFailure({
            jobId: job.id,
            campaignId: campaign.id,
            senderId: sender.id,
            senderEmail: sender.email,
            errorMessage: errMsg,
            status: 'failed',
          });
        } else {
          // Put sender on a brief error cooldown so another healthy sender can rotate in
          this.db.recordSenderError(sender.id, errMsg, 90);
          if (job.attempts < 3) {
            this.db.requeueJob(job.id, campaign.id, `Retrying after error on ${sender.email}: ${errMsg}`);
          } else {
            this.db.completeJobFailure({
              jobId: job.id,
              campaignId: campaign.id,
              senderId: sender.id,
              senderEmail: sender.email,
              errorMessage: errMsg,
              status: 'failed',
            });
          }
        }
      }
    }

    return processedAny;
  }
}
