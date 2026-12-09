import { describe, expect, it } from 'vitest';
import {
  activationProblems,
  canTransition,
  documentCode,
  isEditable,
  obligationCode,
  parseDocumentCode,
} from './obligation';

describe('obligation rules', () => {
  it('allows draft → active → retired and draft → retired only', () => {
    expect(canTransition('draft', 'active')).toBe(true);
    expect(canTransition('draft', 'retired')).toBe(true);
    expect(canTransition('active', 'retired')).toBe(true);
    expect(canTransition('active', 'draft')).toBe(false);
    expect(canTransition('retired', 'active')).toBe(false);
    expect(canTransition('retired', 'draft')).toBe(false);
  });

  it('keeps retired obligations read-only', () => {
    expect(isEditable('draft')).toBe(true);
    expect(isEditable('active')).toBe(true);
    expect(isEditable('retired')).toBe(false);
  });

  it('lists what is missing before activation', () => {
    expect(
      activationProblems({ picUserId: null, firstDueOn: null, businessDayRule: null }),
    ).toEqual(['pic', 'first_due', 'business_day_rule']);
    expect(
      activationProblems({
        picUserId: 'u',
        firstDueOn: '2027-01-15',
        businessDayRule: 'previous_business_day',
      }),
    ).toEqual([]);
  });

  it('formats codes', () => {
    expect(obligationCode(7)).toBe('OBL-0007');
    expect(obligationCode(12345)).toBe('OBL-12345');
  });
});

describe('document codes', () => {
  it('formats and reads DOC references', () => {
    expect(documentCode(7)).toBe('DOC-0007');
    expect(documentCode(12345)).toBe('DOC-12345');
    expect(['DOC-0012', 'doc 12', 'DOC12', ' doc-12 '].map(parseDocumentCode)).toEqual([
      12, 12, 12, 12,
    ]);
    expect(['DOC-', 'document', 'OBL-0012', 'DOC-12a'].map(parseDocumentCode)).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });
});
