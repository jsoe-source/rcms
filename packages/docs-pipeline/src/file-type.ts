import { createHash } from 'node:crypto';

/**
 * File types accepted as source documents. The browser's claimed type is not
 * trusted: `detectFileType` checks the first bytes, and upload is refused when
 * they do not match the claim.
 */
export const SOURCE_FILE_TYPES = {
  'application/pdf': { extensions: ['pdf'], family: 'pdf' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    extensions: ['docx'],
    family: 'zip',
  },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
    extensions: ['xlsx'],
    family: 'zip',
  },
  'application/msword': { extensions: ['doc'], family: 'ole' },
  'application/vnd.ms-excel': { extensions: ['xls'], family: 'ole' },
  'image/png': { extensions: ['png'], family: 'png' },
  'image/jpeg': { extensions: ['jpg', 'jpeg'], family: 'jpeg' },
  'text/plain': { extensions: ['txt'], family: 'text' },
  // Saved emails (S5.3), for example a regulator's query that came by email.
  'message/rfc822': { extensions: ['eml'], family: 'text' },
  'application/vnd.ms-outlook': { extensions: ['msg'], family: 'ole' },
} as const;

export type SourceMimeType = keyof typeof SOURCE_FILE_TYPES;
type Family = (typeof SOURCE_FILE_TYPES)[SourceMimeType]['family'];

/** Matches the Supabase free-tier object limit. */
export const MAX_SOURCE_FILE_BYTES = 50 * 1024 * 1024;

export function isSourceMimeType(value: string): value is SourceMimeType {
  return Object.hasOwn(SOURCE_FILE_TYPES, value);
}

const startsWith = (bytes: Uint8Array, signature: number[]) =>
  bytes.length >= signature.length && signature.every((b, i) => bytes[i] === b);

function detectFamily(bytes: Uint8Array): Family | null {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf'; // %PDF-
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return 'zip'; // PK..
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'ole';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  // Plain text: no NUL bytes in the first 8 KB.
  if (bytes.length > 0 && !bytes.subarray(0, 8192).includes(0)) return 'text';
  return null;
}

/** True when the file's first bytes fit the type the browser claimed. */
export function contentMatchesType(bytes: Uint8Array, mimeType: SourceMimeType): boolean {
  return detectFamily(bytes) === SOURCE_FILE_TYPES[mimeType].family;
}

/** True when the file name's extension fits the claimed type. */
export function extensionMatchesType(fileName: string, mimeType: SourceMimeType): boolean {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  return (SOURCE_FILE_TYPES[mimeType].extensions as readonly string[]).includes(ext);
}

/** The document fingerprint: SHA-256 of the exact bytes, lowercase hex. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
