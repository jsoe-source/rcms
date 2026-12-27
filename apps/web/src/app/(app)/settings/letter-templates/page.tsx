import {
  buildLetter,
  formatLetterNumber,
  jakartaToday,
  LETTER_LANGUAGES,
  LETTER_NUMBER_TOKENS,
  type LetterLanguage,
} from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { listLetterTemplates, type LetterTemplateRow } from '@/lib/letters/templates';
import { ActionForm } from '../action-form';
import { card, input, primary, secondary } from '../styles';
import { saveLetterTemplateAction, setLogoAction } from './actions';
import { LetterPreview, logoDataUrl } from '@/components/letter-preview';
import { SettingsHeading } from '../settings-heading';

export const dynamic = 'force-dynamic';

/** Sample content for the preview only; clearly a placeholder, never a real regulator or rule. */
const SAMPLE: Record<LetterLanguage, { subject: string; addressee: string[]; body: string[] }> = {
  id: {
    subject: '[Perihal surat]',
    addressee: ['[Nama penerima]', '[Instansi]', '[Alamat]'],
    body: ['[Isi surat. Pada S8.2, draf isi dari AI muncul di sini untuk diedit oleh PIC.]'],
  },
  en: {
    subject: '[Letter subject]',
    addressee: ['[Recipient name]', '[Organization]', '[Address]'],
    body: ['[Letter body. From S8.2 the AI body draft appears here for the PIC to edit.]'],
  },
};

/**
 * Company letter templates (S8.1, ADR 0037): per legal entity, one template
 * in Indonesian and one in English. Code fills letterhead, number, date and
 * signatory; AI will only draft the body (S8.2).
 */
export default async function LetterTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<{ lang?: string; logo?: string }>;
}) {
  const session = await requirePermission('tenant.manage');
  const { lang, logo } = await searchParams;
  const language: LetterLanguage = lang === 'en' ? 'en' : 'id';
  const [t, entities] = await Promise.all([
    getTranslations('company.letterTemplates'),
    listLetterTemplates(getDb(), session.tenantId),
  ]);
  const today = jakartaToday(new Date());
  const preview = (tpl: LetterTemplateRow) =>
    buildLetter(tpl, {
      date: today,
      number: formatLetterNumber(tpl.numberFormat, 1, today),
      attachment: null,
      ...SAMPLE[tpl.language],
      cc: [],
    });

  return (
    <>
      <SettingsHeading icon="letterTemplates">{t('title')}</SettingsHeading>
      <p className="mt-1 text-sm text-slate-600">{t('intro')}</p>
      <nav aria-label={t('language')} className="mt-4 flex gap-2 text-sm">
        {LETTER_LANGUAGES.map((l) => (
          <a
            key={l}
            href={`/settings/letter-templates?lang=${l}`}
            aria-current={l === language ? 'page' : undefined}
            className={`rounded-md border px-3 py-1 ${
              l === language
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-300 bg-white'
            }`}
          >
            {t(`languages.${l}`)}
          </a>
        ))}
      </nav>

      {logo === 'saved' || logo === 'removed' || logo === 'invalid' ? (
        <p
          role={logo === 'invalid' ? 'alert' : 'status'}
          className={`mt-4 rounded-md p-3 text-sm ${
            logo === 'invalid' ? 'bg-red-50 text-red-900' : 'bg-emerald-50 text-emerald-900'
          }`}
        >
          {t(`logo.${logo}`)}
        </p>
      ) : null}
      {entities.map((e) => {
        const tpl = e.templates[language];
        return (
          <section key={e.id} className={`mt-6 ${card}`}>
            <h2 className="font-semibold">
              {e.name} · {t(`languages.${language}`)}
            </h2>
            {!tpl ? <p className="mt-1 text-sm text-amber-800">{t('notSet')}</p> : null}
            <div className="mt-3 grid gap-6 lg:grid-cols-2">
              <div className="space-y-6">
                <ActionForm action={saveLetterTemplateAction} className="space-y-3 text-sm">
                  <input type="hidden" name="legalEntityId" value={e.id} />
                  <input type="hidden" name="language" value={language} />
                  <label className="block">
                    <span className="font-medium">{t('letterheadName')}</span>
                    <input
                      name="letterheadName"
                      required
                      maxLength={200}
                      defaultValue={tpl?.letterheadName ?? e.name}
                      className={`${input} mt-1 w-full`}
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium">{t('letterheadLines')}</span>
                    <textarea
                      name="letterheadLines"
                      rows={3}
                      maxLength={1000}
                      defaultValue={tpl?.letterheadLines ?? ''}
                      className={`${input} mt-1 w-full`}
                    />
                    <span className="text-xs text-slate-500">{t('letterheadLinesHint')}</span>
                  </label>
                  <label className="block">
                    <span className="font-medium">{t('place')}</span>
                    <input
                      name="place"
                      required
                      maxLength={100}
                      defaultValue={tpl?.place ?? ''}
                      className={`${input} mt-1 w-full`}
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium">{t('numberFormat')}</span>
                    <input
                      name="numberFormat"
                      required
                      maxLength={100}
                      defaultValue={tpl?.numberFormat ?? '{seq:3}/COMP/{month_roman}/{year}'}
                      className={`${input} mt-1 w-full font-mono`}
                    />
                    <span className="text-xs text-slate-500">
                      {t('numberFormatHint', {
                        tokens: LETTER_NUMBER_TOKENS.map((k) => `{${k}}`).join(' '),
                        seq: '{seq}',
                        seqPadded: '{seq:3}',
                      })}
                    </span>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="font-medium">{t('signatoryName')}</span>
                      <input
                        name="signatoryName"
                        maxLength={200}
                        defaultValue={tpl?.signatoryName ?? ''}
                        className={`${input} mt-1 w-full`}
                      />
                    </label>
                    <label className="block">
                      <span className="font-medium">{t('signatoryTitle')}</span>
                      <input
                        name="signatoryTitle"
                        maxLength={200}
                        defaultValue={tpl?.signatoryTitle ?? ''}
                        className={`${input} mt-1 w-full`}
                      />
                    </label>
                  </div>
                  <label className="block">
                    <span className="font-medium">{t('closing')}</span>
                    <input
                      name="closing"
                      maxLength={100}
                      defaultValue={tpl?.closing ?? ''}
                      placeholder={t('closingHint')}
                      className={`${input} mt-1 w-full`}
                    />
                  </label>
                  <button type="submit" className={primary}>
                    {t('save')}
                  </button>
                </ActionForm>
                {tpl ? (
                  <form
                    action={setLogoAction}
                    className="space-y-2 border-t border-slate-100 pt-4 text-sm"
                  >
                    <input type="hidden" name="templateId" value={tpl.id} />
                    <input type="hidden" name="language" value={language} />
                    <label className="block">
                      <span className="font-medium">{t('logo.label')}</span>
                      <input
                        type="file"
                        name="logo"
                        accept="image/png,image/jpeg"
                        className="mt-1 block w-full text-sm"
                      />
                      <span className="text-xs text-slate-500">{t('logo.hint')}</span>
                    </label>
                    <div className="flex gap-2">
                      <button type="submit" className={secondary}>
                        {t('logo.upload')}
                      </button>
                      {tpl.logo ? (
                        <button type="submit" name="remove" value="1" className={secondary}>
                          {t('logo.remove')}
                        </button>
                      ) : null}
                    </div>
                  </form>
                ) : null}
              </div>
              <div>
                <p className="mb-2 text-xs font-medium tracking-wide text-slate-500 uppercase">
                  {t('preview')}
                </p>
                {tpl ? (
                  <LetterPreview
                    letter={preview(tpl)}
                    label={t('preview')}
                    logoSrc={logoDataUrl(
                      tpl.logo && tpl.logoMimeType
                        ? { bytes: tpl.logo, mimeType: tpl.logoMimeType }
                        : null,
                    )}
                  />
                ) : (
                  <p className="text-sm text-slate-500">{t('previewAfterSave')}</p>
                )}
              </div>
            </div>
          </section>
        );
      })}
    </>
  );
}
