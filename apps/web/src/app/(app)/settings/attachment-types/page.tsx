import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { listAttachmentTypes } from '@/lib/documents/attachments';
import { DOCUMENT_KINDS } from '@/lib/documents/service';
import { ActionForm } from '../action-form';
import {
  addStarterAttachmentTypesAction,
  archiveAttachmentTypeAction,
  createAttachmentTypeAction,
  updateAttachmentTypeAction,
} from '../company-actions';
import { card, danger, input, primary, secondary } from '../styles';
import { SettingsHeading } from '../settings-heading';

export const dynamic = 'force-dynamic';

/** Attachment types and the document types that should have them (R8.3). */
export default async function AttachmentTypesPage() {
  const session = await requirePermission('tenant.manage');
  const [t, tDocs, types] = await Promise.all([
    getTranslations('company'),
    getTranslations('documents'),
    listAttachmentTypes(getDb(), session.tenantId),
  ]);
  const kindBoxes = (selected: readonly string[]) => (
    <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      <legend className="sr-only">{t('attachmentTypes.expectedForHint')}</legend>
      {DOCUMENT_KINDS.map((k) => (
        <label key={k} className="flex items-center gap-1.5">
          <input
            type="checkbox"
            name="expectedFor"
            value={k}
            defaultChecked={selected.includes(k)}
          />
          {tDocs(`kinds.${k}`)}
        </label>
      ))}
    </fieldset>
  );

  return (
    <>
      <SettingsHeading icon="attachmentTypes">{t('attachmentTypes.title')}</SettingsHeading>
      <p className="mt-1 text-sm text-slate-600">{t('attachmentTypes.intro')}</p>

      <section className={`mt-6 ${card}`}>
        <h2 className="font-semibold">{t('attachmentTypes.add')}</h2>
        <ActionForm action={createAttachmentTypeAction} resetOnDone className="mt-3 space-y-3">
          <input
            name="name"
            required
            maxLength={100}
            placeholder={t('attachmentTypes.name')}
            aria-label={t('attachmentTypes.name')}
            className={`${input} w-72`}
          />
          <div>
            <p className="mb-1 text-xs text-slate-500">{t('attachmentTypes.expectedForHint')}</p>
            {kindBoxes([])}
          </div>
          <button type="submit" className={primary}>
            {t('add')}
          </button>
        </ActionForm>
        {types.length === 0 ? (
          <ActionForm
            action={addStarterAttachmentTypesAction}
            className="mt-4 border-t border-slate-100 pt-4"
          >
            <button type="submit" className={secondary}>
              {t('attachmentTypes.starters')}
            </button>
            <p className="mt-1 text-xs text-slate-500">{t('attachmentTypes.startersHint')}</p>
          </ActionForm>
        ) : null}
      </section>

      {types.length === 0 ? (
        <p className="mt-6 text-sm text-slate-500">{t('attachmentTypes.empty')}</p>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">
                  {t('attachmentTypes.name')} · {t('attachmentTypes.expectedFor')}
                </th>
                <th className="px-4 py-2 font-medium">{t('attachmentTypes.attachments')}</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {types.map((ty) => (
                <tr key={ty.id} className="border-t border-slate-100 align-top">
                  <td className="px-4 py-3">
                    <ActionForm action={updateAttachmentTypeAction} className="space-y-2">
                      <input type="hidden" name="id" value={ty.id} />
                      <input
                        name="name"
                        defaultValue={ty.name}
                        required
                        maxLength={100}
                        aria-label={t('attachmentTypes.name')}
                        className={`${input} w-64`}
                      />
                      {kindBoxes(ty.expectedFor)}
                      <button type="submit" className={secondary}>
                        {t('save')}
                      </button>
                    </ActionForm>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{ty.attachmentCount}</td>
                  <td className="px-4 py-3 text-right">
                    <ActionForm action={archiveAttachmentTypeAction}>
                      <input type="hidden" name="id" value={ty.id} />
                      <button type="submit" className={danger}>
                        {t('archive')}
                      </button>
                    </ActionForm>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-500">{t('attachmentTypes.archiveHint')}</p>
    </>
  );
}
