import { EVENT_KINDS, jakartaToday } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { eventFormOptions } from '@/lib/events/service';
import { getLetter } from '@/lib/letters/outgoing';
import { EventFields } from '../event-fields';
import { NewEventForm } from './new-event-form';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

/** Log a regulator interaction (S5.1); `?parent=` starts a follow-up. */
export default async function NewEventPage({
  searchParams,
}: {
  searchParams: Promise<{ parent?: string; kind?: string; letter?: string }>;
}) {
  const session = await requirePermission('obligation.write');
  const { parent, kind, letter } = await searchParams;
  const [t, options, sent] = await Promise.all([
    getTranslations('events'),
    eventFormOptions(getDb(), session.tenantId),
    letter ? getLetter(getDb(), session.tenantId, letter) : null,
  ]);
  // Logging a final letter (S8.2): its number, date and subject are filled in.
  const sentLetter = sent?.letter.status === 'final' ? sent : null;
  const parentRow = options.events.find((e) => e.id === parent);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        icon={NAV_ICONS.events}
        back={{ href: '/events', label: t('back') }}
        title={parentRow ? t('newFollowUp') : t('new')}
      />
      {options.issuers.length === 0 ? (
        <p className="mt-4 text-sm text-slate-600">
          {t('noIssuers')}{' '}
          <Link href="/settings/issuers" className="underline">
            {t('manageIssuers')}
          </Link>
        </p>
      ) : (
        <NewEventForm>
          <EventFields
            options={options}
            values={{
              occurredOn: sentLetter?.letter.letterDate ?? jakartaToday(new Date()),
              ...(sentLetter
                ? {
                    title: sentLetter.letter.subject,
                    referenceNo: sentLetter.letter.letterNumber,
                    legalEntityId: sentLetter.letter.legalEntityId,
                    issuerId: sentLetter.event?.issuerId,
                  }
                : {}),
              parentId: parentRow?.id ?? null,
              // A next-step prompt can preset the type, such as a reply letter.
              kind: (EVENT_KINDS as readonly string[]).includes(kind ?? '') ? kind : undefined,
            }}
          />
        </NewEventForm>
      )}
    </div>
  );
}
