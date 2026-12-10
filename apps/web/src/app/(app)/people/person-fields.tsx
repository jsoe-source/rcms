import { getTranslations } from 'next-intl/server';

const input = 'mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm';

export interface PersonOptions {
  entities: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  members: { id: string; name: string }[];
}

/** The fields of a staff record, for adding and editing (S4.2). */
export async function PersonFields({
  options,
  values,
}: {
  options: PersonOptions;
  values?: {
    fullName: string;
    employeeNo: string | null;
    position: string | null;
    legalEntityId: string | null;
    departmentId: string | null;
    userId: string | null;
  };
}) {
  const t = await getTranslations('people.form');
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-sm">
        <span className="font-medium">{t('fullName')}</span>
        <input
          name="fullName"
          required
          maxLength={200}
          defaultValue={values?.fullName ?? ''}
          className={input}
        />
      </label>
      <label className="block text-sm">
        <span className="font-medium">{t('employeeNo')}</span>
        <input
          name="employeeNo"
          maxLength={50}
          defaultValue={values?.employeeNo ?? ''}
          className={input}
        />
      </label>
      <label className="block text-sm">
        <span className="font-medium">{t('position')}</span>
        <input
          name="position"
          maxLength={200}
          defaultValue={values?.position ?? ''}
          className={input}
        />
      </label>
      <label className="block text-sm">
        <span className="font-medium">{t('user')}</span>
        <select name="userId" defaultValue={values?.userId ?? ''} className={input}>
          <option value="">{t('noUser')}</option>
          {options.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      {options.entities.length > 1 ? (
        <label className="block text-sm">
          <span className="font-medium">{t('legalEntity')}</span>
          <select name="legalEntityId" defaultValue={values?.legalEntityId ?? ''} className={input}>
            <option value="">{t('none')}</option>
            {options.entities.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <input type="hidden" name="legalEntityId" value={values?.legalEntityId ?? ''} />
      )}
      <label className="block text-sm">
        <span className="font-medium">{t('department')}</span>
        <select name="departmentId" defaultValue={values?.departmentId ?? ''} className={input}>
          <option value="">{t('none')}</option>
          {options.departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
