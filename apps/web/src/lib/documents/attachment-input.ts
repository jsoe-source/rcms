/**
 * The attachment fields of an upload (R8.3). Kept apart from attachments.ts so
 * the document service can use the schema without an import cycle.
 */
import { z } from 'zod';

export const MAX_ATTACHMENTS = 20;

const optionalText = z
  .string()
  .trim()
  .max(500)
  .optional()
  .nullable()
  .transform((v) => v || null);
const optionalDate = z
  .union([z.iso.date(), z.literal('')])
  .optional()
  .nullable()
  .transform((v) => v || null);

/** One attachment file the browser uploaded, with its details. */
export const attachmentFileInput = z.object({
  key: z.string().min(1),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string(),
  attachmentTypeId: z.uuid(),
  title: optionalText,
  reference: optionalText,
  issuedOn: optionalDate,
});
export type AttachmentFile = z.output<typeof attachmentFileInput>;
export type CheckedAttachment = AttachmentFile & { bytes: Uint8Array; sha256: string };
