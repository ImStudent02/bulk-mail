import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AttachmentRef } from '../../shared/types';
import { OutgoingAttachment } from './smtpMailer';

export function sanitizeStoredFilename(originalName: string): string {
  const base = path.basename(originalName || 'attachment');
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || 'file';
}

export function saveUploadedAttachment(
  uploadsDir: string,
  file: { originalname: string; mimetype: string; buffer: Buffer; size: number }
): AttachmentRef {
  fs.mkdirSync(uploadsDir, { recursive: true });
  const id = crypto.randomUUID();
  const safeBase = sanitizeStoredFilename(file.originalname);
  const storedName = `${id}-${safeBase}`;
  const fullPath = path.join(uploadsDir, storedName);
  fs.writeFileSync(fullPath, file.buffer);

  return {
    id,
    filename: path.basename(file.originalname) || safeBase,
    storedName,
    contentType: file.mimetype || 'application/octet-stream',
    size: file.size || file.buffer.length,
  };
}

export function resolveAttachmentFiles(
  attachments: AttachmentRef[] | undefined,
  uploadsDir: string
): OutgoingAttachment[] {
  if (!attachments || attachments.length === 0) return [];

  const resolved: OutgoingAttachment[] = [];
  for (const item of attachments) {
    const safeStored = path.basename(item.storedName || '');
    if (!safeStored || safeStored !== item.storedName) {
      throw new Error(`Invalid attachment path: ${item.filename}`);
    }
    const fullPath = path.join(uploadsDir, safeStored);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Attachment file not found on disk: ${item.filename}`);
    }
    resolved.push({
      filename: item.filename || safeStored,
      path: fullPath,
      contentType: item.contentType || undefined,
    });
  }
  return resolved;
}

export function removeUnreferencedAttachments(
  candidates: AttachmentRef[],
  referencedStoredNames: Set<string>,
  uploadsDir: string
): void {
  for (const item of candidates) {
    const safeStored = path.basename(item.storedName || '');
    if (!safeStored || safeStored !== item.storedName) continue;
    if (referencedStoredNames.has(safeStored)) continue;
    const fullPath = path.join(uploadsDir, safeStored);
    try {
      if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } catch {
      // Ignore cleanup errors
    }
  }
}
