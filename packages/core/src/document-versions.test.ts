import { describe, expect, it } from 'vitest';
import {
  moveObligationsByDefault,
  relationDirection,
  renewalDate,
  standaloneStatus,
  versionLinkProblems,
  versionStatuses,
  type LinkableDocument,
  type VersionDates,
} from './document-versions';

const v = (
  id: string,
  versionNo: number,
  effectiveOn: string | null,
  expiresOn: string | null,
): VersionDates => ({ id, versionNo, effectiveOn, expiresOn });

const annual = [
  v('2024', 1, '2024-01-01', '2024-12-31'),
  v('2025', 2, '2025-01-01', '2025-12-31'),
  v('2026', 3, '2026-01-01', '2026-12-31'),
];

describe('versionStatuses', () => {
  it('makes the newest version in effect current and older ones superseded', () => {
    expect(Object.fromEntries(versionStatuses(annual, '2026-12-08'))).toEqual({
      '2024': 'superseded',
      '2025': 'superseded',
      '2026': 'current',
    });
  });

  it('keeps a renewal signed in advance upcoming until it takes effect', () => {
    const withRenewal = [...annual, v('2027', 4, '2027-01-01', '2027-12-31')];
    expect(versionStatuses(withRenewal, '2026-12-31').get('2026')).toBe('current');
    expect(versionStatuses(withRenewal, '2026-12-31').get('2027')).toBe('upcoming');
    // On the effective day the renewal takes over.
    expect(versionStatuses(withRenewal, '2027-01-01').get('2027')).toBe('current');
    expect(versionStatuses(withRenewal, '2027-01-01').get('2026')).toBe('superseded');
  });

  it('expires the version in effect the day after its expiry date', () => {
    expect(versionStatuses(annual, '2026-12-31').get('2026')).toBe('current');
    expect(versionStatuses(annual, '2027-01-01').get('2026')).toBe('expired');
    expect(versionStatuses(annual, '2027-01-01').get('2025')).toBe('superseded');
  });

  it('treats a missing effective date as in effect, and orders by version number', () => {
    const undated = [v('b', 2, null, null), v('a', 1, null, null)];
    expect(Object.fromEntries(versionStatuses(undated, '2026-01-01'))).toEqual({
      a: 'superseded',
      b: 'current',
    });
  });

  it('marks every version upcoming when none is in effect yet', () => {
    const future = [v('a', 1, '2030-01-01', null), v('b', 2, '2031-01-01', null)];
    expect([...versionStatuses(future, '2026-01-01').values()]).toEqual(['upcoming', 'upcoming']);
  });
});

describe('standaloneStatus', () => {
  it('is current without dates, and follows effective and expiry dates', () => {
    expect(standaloneStatus({ effectiveOn: null, expiresOn: null }, '2026-12-08')).toBe('current');
    expect(standaloneStatus({ effectiveOn: '2027-01-01', expiresOn: null }, '2026-12-08')).toBe(
      'upcoming',
    );
    expect(standaloneStatus({ effectiveOn: null, expiresOn: '2026-12-07' }, '2026-12-08')).toBe(
      'expired',
    );
  });
});

describe('renewalDate', () => {
  it('counts from the newest version, even before it takes effect', () => {
    expect(renewalDate(annual)).toBe('2026-12-31');
    expect(renewalDate([...annual, v('2027', 4, '2027-01-01', '2027-12-31')])).toBe('2027-12-31');
    expect(renewalDate([v('x', 1, null, null)])).toBeNull();
    expect(renewalDate([])).toBeNull();
  });
});

describe('versionLinkProblems', () => {
  const doc = (over: Partial<LinkableDocument>): LinkableDocument => ({
    id: 'x',
    kind: 'contract',
    archived: false,
    effectiveOn: null,
    familyId: null,
    hasSuccessor: false,
    ...over,
  });

  it('allows linking two active standalone documents of the same type', () => {
    expect(versionLinkProblems(doc({ id: 'a' }), doc({ id: 'b' }))).toEqual([]);
    // Adding after the latest version of an existing family is fine too.
    expect(versionLinkProblems(doc({ id: 'a', familyId: 'f' }), doc({ id: 'b' }))).toEqual([]);
  });

  it('lists every problem', () => {
    expect(versionLinkProblems(doc({ id: 'a' }), doc({ id: 'a' }))).toEqual(['same']);
    expect(
      versionLinkProblems(
        doc({ id: 'a', hasSuccessor: true, effectiveOn: '2026-01-01', archived: true }),
        doc({ id: 'b', kind: 'license', familyId: 'g', effectiveOn: '2025-01-01' }),
      ),
    ).toEqual(['archived', 'kind', 'notLatest', 'alreadyVersioned', 'order']);
  });
});

describe('relationDirection', () => {
  it('reads outgoing from the source document and incoming from the other', () => {
    const r = { documentId: 'addendum', relatedDocumentId: 'agreement' };
    expect(relationDirection(r, 'addendum')).toBe('outgoing');
    expect(relationDirection(r, 'agreement')).toBe('incoming');
  });
});

describe('moveObligationsByDefault', () => {
  it('moves obligations by default only into a version already in effect', () => {
    expect(moveObligationsByDefault('current')).toBe(true);
    expect(moveObligationsByDefault('expired')).toBe(true);
    expect(moveObligationsByDefault('upcoming')).toBe(false);
    expect(moveObligationsByDefault('superseded')).toBe(false);
  });
});
