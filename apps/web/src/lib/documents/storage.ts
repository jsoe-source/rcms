/**
 * Object storage behind an adapter (CLAUDE.md stack): Supabase Storage in hosted
 * environments, an in-memory fake in tests.
 */
/** Private bucket for source documents (docs/setup-supabase-vercel.md). */
export const SOURCE_DOCUMENTS_BUCKET = 'source-documents';

export interface ObjectStorage {
  /** A one-time URL the browser uploads the file to directly (no size limit from our servers). */
  createUploadUrl(key: string): Promise<{ token: string; path: string }>;
  read(key: string): Promise<Uint8Array | null>;
  /** A short-lived link that downloads the file under its original name. */
  createDownloadUrl(key: string, fileName: string, expiresInSeconds: number): Promise<string>;
  /** Only for uploads that were never recorded (duplicates, rejected files). */
  discard(key: string): Promise<void>;
}

export class MemoryStorage implements ObjectStorage {
  readonly objects = new Map<string, Uint8Array>();
  readonly issued = new Set<string>();

  async createUploadUrl(key: string) {
    this.issued.add(key);
    return { token: `token-${key}`, path: key };
  }
  async read(key: string) {
    return this.objects.get(key) ?? null;
  }
  async createDownloadUrl(key: string, fileName: string, expiresInSeconds: number) {
    return `memory://${key}?download=${encodeURIComponent(fileName)}&expires=${expiresInSeconds}`;
  }
  async discard(key: string) {
    this.objects.delete(key);
  }
}
