/** Test helper: records an evidence row directly, so a deadline can be submitted (S3.4). */
import { type Db, schema, withTenant } from '@rcms/db';
import { uuidv7 } from 'uuidv7';

export async function giveEvidence(db: Db, tenantId: string, occurrenceId: string) {
  await withTenant(db, tenantId, (tx) =>
    tx.insert(schema.evidence).values({
      tenantId,
      occurrenceId,
      storageKey: `test/${uuidv7()}`,
      fileName: 'evidence.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1,
      sha256: '0'.repeat(64),
    }),
  );
}
