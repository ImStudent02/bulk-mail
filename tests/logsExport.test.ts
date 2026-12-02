import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatCampaignLogsCsv,
  formatCampaignLogsText,
} from '../client/src/utils/clipboard';
import type { CampaignDTO, CampaignJobDTO } from '../shared/types';

const sampleCampaign: CampaignDTO = {
  id: 7,
  name: 'Spring Launch',
  listId: 1,
  listName: 'VIP Leads',
  subjectTemplate: 'Hello',
  bodyHtmlTemplate: '<p>Hi</p>',
  bodyTextTemplate: 'Hi',
  bodySourceType: 'editor',
  aiMode: 'none',
  protectedTokens: [],
  senderIds: [],
  attachments: [],
  includeUnsubscribe: true,
  status: 'completed',
  totalJobs: 2,
  sentCount: 1,
  failedCount: 1,
  skippedCount: 0,
  pendingCount: 0,
  createdAt: '2026-12-02T10:00:00.000Z',
  startedAt: '2026-12-02T10:00:01.000Z',
  completedAt: '2026-12-02T10:01:00.000Z',
};

const sampleJobs: CampaignJobDTO[] = [
  {
    id: 1,
    campaignId: 7,
    recipientEmail: 'ok@example.com',
    senderId: 1,
    senderEmail: 'from@example.com',
    status: 'sent',
    finalSubject: 'Hi, "Alex"',
    finalBodyPreview: 'Hi Alex',
    aiUsed: 'none',
    errorMessage: null,
    attempts: 1,
    sentAt: '2026-12-02T10:00:05.000Z',
    createdAt: '2026-12-02T10:00:00.000Z',
  },
  {
    id: 2,
    campaignId: 7,
    recipientEmail: 'bad@example.com',
    senderId: 1,
    senderEmail: 'from@example.com',
    status: 'failed',
    finalSubject: 'Hi',
    finalBodyPreview: null,
    aiUsed: null,
    errorMessage: '550 5.1.1 User unknown, rejected',
    attempts: 1,
    sentAt: null,
    createdAt: '2026-12-02T10:00:00.000Z',
  },
];

test('formats campaign logs cleanly as readable text and RFC-4180 CSV', () => {
  const txt = formatCampaignLogsText(sampleCampaign, sampleJobs);
  assert.ok(txt.includes('Campaign: Spring Launch'));
  assert.ok(txt.includes('[SENT] ok@example.com via from@example.com'));
  assert.ok(txt.includes('[FAILED] bad@example.com via from@example.com'));
  assert.ok(txt.includes('Error: 550 5.1.1 User unknown, rejected'));

  const csv = formatCampaignLogsCsv(sampleJobs);
  const lines = csv.split('\r\n');
  assert.equal(lines.length, 3);
  assert.ok(lines[1].includes('"Hi, ""Alex"""'));
  assert.ok(lines[2].includes('"550 5.1.1 User unknown, rejected"'));
});
