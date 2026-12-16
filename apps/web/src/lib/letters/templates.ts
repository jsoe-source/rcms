/**
 * Company letter templates (S8.1, ADR 0037): one per legal entity and letter
 * language. Admins edit them in Settings → Letter templates; S8.2 letter
 * drafts use them for everything but the body.
 */
import { createHash } from 'node:crypto';
import { recordAudit } from '@rcms/audit';
import {
  LETTER_LANGUAGES,
  type LetterLanguage,
  type LetterTemplateFields,
  numberFormatProblem,
} from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

const { legalEntity, letterTemplate } = schema;

export interface Actor {
  tenantId: string;
  userId: string;
}

export type LetterTemplateProblem = 'invalid' | 'entity' | 'number_format' | 'logo';

export class LetterTemplateError extends Error {
  constructor(readonly problem: LetterTemplateProblem) {
    super(`Letter template refused: ${problem}`);
    this.name = 'LetterTemplateError';
  }
}

const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);

export const letterTemplateInput = z.object({
  legalEntityId: z.uuid(),
  language: z.enum(LETTER_LANGUAGES),
  letterheadName: z.string().trim().min(1).max(200),
  letterheadLines: optional(1000),
  place: z.string().trim().min(1).max(100),
  numberFormat: z.string().trim().min(1).max(100),
  signatoryName: optional(200),
  signatoryTitle: optional(200),
  closing: optional(100),
});
export type LetterTemplateInput = z.input<typeof letterTemplateInput>;

const FIELDS = [
  'letterheadName',
  'letterheadLines',
  'place',
  'numberFormat',
  'signatoryName',
  'signatoryTitle',
  'closing',
] as const;

/** Creates or updates the template for one legal entity and language. Audited. */
export async function saveLetterTemplate(db: Db, actor: Actor, input: unknown) {
  const r = letterTemplateInput.safeParse(input);
  if (!r.success) throw new LetterTemplateError('invalid');
  const data = r.data;
  if (numberFormatProblem(data.numberFormat)) throw new LetterTemplateError('number_format');
  return withTenant(db, actor.tenantId, async (tx) => {
    const [entity] = await tx
      .select({ id: legalEntity.id })
      .from(legalEntity)
      .where(and(eq(legalEntity.id, data.legalEntityId), isNull(legalEntity.archivedAt)));
    if (!entity) throw new LetterTemplateError('entity');
    const [current] = await tx
      .select()
      .from(letterTemplate)
      .where(
        and(
          eq(letterTemplate.legalEntityId, data.legalEntityId),
          eq(letterTemplate.language, data.language),
        ),
      )
      .for('update');
    const values = Object.fromEntries(FIELDS.map((k) => [k, data[k]])) as Pick<
      typeof data,
      (typeof FIELDS)[number]
    >;
    if (!current) {
      const [row] = await tx
        .insert(letterTemplate)
        .values({
          tenantId: actor.tenantId,
          legalEntityId: data.legalEntityId,
          language: data.language,
          ...values,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'letter_template.created',
        entityType: 'letter_template',
        entityId: row!.id,
        after: { legalEntityId: data.legalEntityId, language: data.language, ...values },
      });
      return row!;
    }
    const changed = FIELDS.filter((k) => (current[k] ?? null) !== (values[k] ?? null));
    if (!changed.length) return current;
    const [row] = await tx
      .update(letterTemplate)
      .set({ ...values, updatedAt: new Date(), updatedBy: actor.userId })
      .where(eq(letterTemplate.id, current.id))
      .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'letter_template.updated',
      entityType: 'letter_template',
      entityId: current.id,
      before: Object.fromEntries(changed.map((k) => [k, current[k] ?? null])),
      after: Object.fromEntries(changed.map((k) => [k, values[k] ?? null])),
    });
    return row!;
  });
}

export type LetterTemplateRow = typeof letterTemplate.$inferSelect;

/** Active legal entities, each with its templates by language (missing ones are null). */
export async function listLetterTemplates(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const entities = await tx
      .select({ id: legalEntity.id, name: legalEntity.name })
      .from(legalEntity)
      .where(isNull(legalEntity.archivedAt))
      .orderBy(asc(legalEntity.name));
    const templates = await tx.select().from(letterTemplate);
    return entities.map((e) => ({
      ...e,
      templates: Object.fromEntries(
        LETTER_LANGUAGES.map((lang) => [
          lang,
          templates.find((t) => t.legalEntityId === e.id && t.language === lang) ?? null,
        ]),
      ) as Record<LetterLanguage, LetterTemplateRow | null>,
    }));
  });
}

export type LetterTemplate = LetterTemplateFields & {
  id: string;
  legalEntityId: string;
  logo: { bytes: Uint8Array; mimeType: LogoMimeType } | null;
};

/** The template a letter uses, inside a tenant transaction; null if not set up. */
export async function letterTemplateInTx(
  tx: Tx,
  legalEntityId: string,
  language: LetterLanguage,
): Promise<LetterTemplate | null> {
  if (!z.uuid().safeParse(legalEntityId).success) return null;
  const [row] = await tx
    .select()
    .from(letterTemplate)
    .where(
      and(eq(letterTemplate.legalEntityId, legalEntityId), eq(letterTemplate.language, language)),
    );
  if (!row) return null;
  return {
    id: row.id,
    legalEntityId: row.legalEntityId,
    language: row.language,
    letterheadName: row.letterheadName,
    letterheadLines: row.letterheadLines,
    place: row.place,
    numberFormat: row.numberFormat,
    signatoryName: row.signatoryName,
    signatoryTitle: row.signatoryTitle,
    closing: row.closing,
    logo:
      row.logo && isLogoMimeType(row.logoMimeType)
        ? { bytes: row.logo, mimeType: row.logoMimeType }
        : null,
  };
}

/** The template a letter uses, as fields for @rcms/core buildLetter; null if not set up. */
export async function getLetterTemplate(
  db: Db,
  tenantId: string,
  legalEntityId: string,
  language: LetterLanguage,
): Promise<LetterTemplate | null> {
  return withTenant(db, tenantId, (tx) => letterTemplateInTx(tx, legalEntityId, language));
}

// ------------------------------------------------ letterhead logo (S8.2)

export const LOGO_MIME_TYPES = ['image/png', 'image/jpeg'] as const;
export type LogoMimeType = (typeof LOGO_MIME_TYPES)[number];
export const MAX_LOGO_BYTES = 300 * 1024;

const isLogoMimeType = (v: unknown): v is LogoMimeType =>
  typeof v === 'string' && (LOGO_MIME_TYPES as readonly string[]).includes(v);

/** The image type from the file's first bytes, never from its name or the browser's claim. */
export function sniffLogo(bytes: Uint8Array): LogoMimeType | null {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.every((b, i) => bytes[i] === b)) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return null;
}

/**
 * Sets or removes (bytes null) the letterhead logo of one template. PNG or
 * JPEG up to 300 KB, checked by its bytes. Audited by size and hash only.
 */
export async function setLetterLogo(
  db: Db,
  actor: Actor,
  templateId: string,
  bytes: Uint8Array | null,
) {
  if (!z.uuid().safeParse(templateId).success) throw new LetterTemplateError('invalid');
  let mimeType: LogoMimeType | null = null;
  if (bytes) {
    if (!bytes.length || bytes.length > MAX_LOGO_BYTES) throw new LetterTemplateError('logo');
    mimeType = sniffLogo(bytes);
    if (!mimeType) throw new LetterTemplateError('logo');
  }
  return withTenant(db, actor.tenantId, async (tx) => {
    const [row] = await tx
      .update(letterTemplate)
      .set({
        logo: bytes,
        logoMimeType: mimeType,
        updatedAt: new Date(),
        updatedBy: actor.userId,
      })
      .where(eq(letterTemplate.id, templateId))
      .returning({ id: letterTemplate.id });
    if (!row) throw new LetterTemplateError('invalid');
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: bytes ? 'letter_template.logo_set' : 'letter_template.logo_removed',
      entityType: 'letter_template',
      entityId: templateId,
      after: bytes
        ? {
            mimeType,
            sizeBytes: bytes.length,
            sha256: createHash('sha256').update(bytes).digest('hex'),
          }
        : null,
    });
  });
}
