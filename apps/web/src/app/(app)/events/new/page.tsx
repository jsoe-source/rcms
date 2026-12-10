import { EVENT_KINDS, jakartaToday } from '@rcms/core';
import { PageHeading } from '@rcms/ui';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { eventFormOptions } from '@/lib/events/service';
import { createEventAction } from '../actions';
import { EventFields } from '../event-fields';
import { EventForm } from '../event-form';

export const dynamic = 'force-dynamic';

/** Log a regulator interaction (S5.1); `?parent=` starts a follow-up. */
export default async function NewEventPage({
  searchParams,
}: {
  searchParams: Promise<{ parent?: string; kind?: string }>;
}) {
  const session = await requirePermission('obligation.write');
  const { parent, kind } = await searchParams;
  const [t, options] = await Promise.all([
    getTranslations('events'),
    eventFormOptions(getDb(), session.tenantId),
  ]);
  const parentRow = options.events.find((e) => e.id === parent);
  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/events" className="text-sm text-slate-600 underline">
        {t('back')}
      </Link>
      <PageHeading>{parentRow ? t('newFollowUp') : t('new')}</PageHeading>
      {options.issuers.length === 0 ? (
        <p className="mt-4 text-sm text-slate-600">
          {t('noIssuers')}{' '}
          <Link href="/settings/issuers" className="underline">
            {t('manageIssuers')}
          </Link>
        </p>
      ) : (
        <EventForm
          action={createEventAction}
          className="mt-6 space-y-4 rounded-lg border border-slate-200 bg-white p-5"
        >
          <EventFields
            options={options}
            values={{
              occurredOn: jakartaToday(new Date()),
              parentId: parentRow?.id ?? null,
              // A next-step prompt can preset the type, such as a reply letter.
              kind: (EVENT_KINDS as readonly string[]).includes(kind ?? '') ? kind : undefined,
            }}
          />
          <button
            type="submit"
            className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white"
          >
            {t('save')}
          </button>
        </EventForm>
      )}
    </div>
  );
}
