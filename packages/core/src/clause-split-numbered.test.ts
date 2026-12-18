import { describe, expect, it } from 'vitest';
import { splitIntoClauses } from './clause-split';

// A made-up services agreement. Names, numbers and amounts are placeholders.
const CONTRACT_P1 = `SERVICES AGREEMENT
CONTENTS
1. DEFINITIONS ........ 2
2. SERVICES ........ 2
3. FEES AND PAYMENT ........ 3
THIS AGREEMENT is made on [date]
BETWEEN
(1) [Company A] (the "Customer"); and
(2) [Company B] (the "Supplier").
WHEREAS
A. The Customer wishes to appoint the Supplier.
IT IS AGREED as follows:
1. DEFINITIONS
1.1 In this Agreement the following terms have these meanings:
(a) "Services" means the services in Schedule 1;
(b) "Fees" means the fees in Schedule 2.
1.2 Headings do not affect interpretation.`;

const CONTRACT_P2 = `Page 2 of 4
2. SERVICES
2.1 The Supplier shall provide the Services with reasonable
skill and care.
2.2 Service Levels
2.2.1 The Supplier shall meet the service levels in Schedule 1.
2.2.2 The Supplier shall report on the service levels each
month by the [day] business day.
3. FEES AND PAYMENT
The Customer shall pay the Fees as follows.
3.1 The Supplier shall invoice monthly in arrears.
3.2 The Customer shall pay each invoice within [X] days.`;

const CONTRACT_P3 = `IN WITNESS WHEREOF the parties have signed this Agreement.
Signed for and on behalf of [Company A]
Name: [name]
SCHEDULE 1
SERVICES
1. The Supplier provides helpdesk support.
2. The Supplier provides monthly reports.
SCHEDULE 2
FEES
The monthly fee is [amount].`;

describe('splitIntoClauses on numbered documents (S7.2c)', () => {
  const r = splitIntoClauses([CONTRACT_P1, CONTRACT_P2, CONTRACT_P3]);

  it('reads a contract by its decimal numbering and schedules', () => {
    expect(r.structure).toBe('numbered');
    expect(r.confidence).toBe('high');
    expect(r.issues).toEqual(['numbered_document']);
    expect(r.clauses.map((c) => c.reference)).toEqual([
      'Clause 1.1',
      'Clause 1.2',
      'Clause 2.1',
      'Clause 2.2.1',
      'Clause 2.2.2',
      'Clause 3',
      'Clause 3.1',
      'Clause 3.2',
      'Schedule 1 paragraph 1',
      'Schedule 1 paragraph 2',
      'Schedule 2',
    ]);
  });

  it('skips the contents, parties, recitals and signature block', () => {
    const all = r.clauses.map((c) => c.text).join('\n');
    expect(all).not.toMatch(/\.\.\.\.|WHEREAS|BETWEEN|Signed for|Name:/);
  });

  it('uses titles as headings, keeps lists and joins wrapped lines', () => {
    const c11 = r.clauses[0]!;
    expect(c11.heading).toBe('DEFINITIONS');
    expect(c11.text).toBe(
      'In this Agreement the following terms have these meanings:\n(a) "Services" means the services in Schedule 1;\n(b) "Fees" means the fees in Schedule 2.',
    );
    const c221 = r.clauses.find((c) => c.reference === 'Clause 2.2.1')!;
    expect(c221.heading).toBe('SERVICES › Service Levels');
    expect(c221.page).toBe(2);
    const c21 = r.clauses.find((c) => c.reference === 'Clause 2.1')!;
    expect(c21.text).toBe(
      'The Supplier shall provide the Services with reasonable skill and care.',
    );
    expect(r.clauses.find((c) => c.reference === 'Clause 3')!.text).toBe(
      'The Customer shall pay the Fees as follows.',
    );
  });

  it('gives schedule clauses the schedule as heading and page', () => {
    const s = r.clauses.find((c) => c.reference === 'Schedule 1 paragraph 2')!;
    expect(s.heading).toBe('Schedule 1 SERVICES');
    expect(s.text).toBe('The Supplier provides monthly reports.');
    expect(s.page).toBe(3);
    expect(r.clauses.at(-1)).toMatchObject({
      reference: 'Schedule 2',
      heading: 'Schedule 2 FEES',
      text: 'The monthly fee is [amount].',
    });
  });

  it('uses "Section" when the document does', () => {
    const doc = [
      'Section 1 - Scope',
      'This policy applies to all staff.',
      'Section 2 - Reporting',
      '2.1 Staff shall report incidents within [X] hours.',
      '2.2 The compliance team keeps a register.',
    ].join('\n');
    const res = splitIntoClauses([doc]);
    expect(res.structure).toBe('numbered');
    expect(res.clauses.map((c) => [c.reference, c.heading])).toEqual([
      ['Section 1', 'Scope'],
      ['Section 2.1', 'Reporting'],
      ['Section 2.2', 'Reporting'],
    ]);
  });

  it('uses "Angka" and Lampiran for Indonesian numbered documents', () => {
    const doc = [
      'KEBIJAKAN [CONTOH]',
      '1. RUANG LINGKUP',
      '1.1 Kebijakan ini berlaku bagi seluruh pegawai dan direksi.',
      '2. KEWAJIBAN',
      '2.1 Setiap pegawai wajib melaporkan benturan kepentingan',
      'kepada atasan dalam waktu [X] hari kerja.',
      '2.2 Atasan wajib meneruskan laporan tersebut kepada fungsi kepatuhan.',
      'Demikianlah kebijakan ini ditetapkan.',
      'LAMPIRAN I',
      'FORMULIR LAPORAN',
      'Isi formulir dengan lengkap.',
    ].join('\n');
    const res = splitIntoClauses([doc]);
    expect(res.clauses.map((c) => c.reference)).toEqual([
      'Angka 1.1',
      'Angka 2.1',
      'Angka 2.2',
      'Lampiran I',
    ]);
    expect(res.clauses[1]!.text).toBe(
      'Setiap pegawai wajib melaporkan benturan kepentingan kepada atasan dalam waktu [X] hari kerja.',
    );
  });

  it('splits a flat numbered list into clauses', () => {
    const doc = [
      'Terms of use',
      '1. The user shall keep the password secret.',
      '2. The user shall not share the account.',
      '3. The provider may suspend accounts that break these terms.',
    ].join('\n');
    const res = splitIntoClauses([doc]);
    expect(res.structure).toBe('numbered');
    expect(res.clauses.map((c) => c.reference)).toEqual(['Clause 1', 'Clause 2', 'Clause 3']);
  });

  it('leaves out-of-order numbers as text and lowers confidence', () => {
    const doc = [
      '1. SCOPE',
      '1.1 This applies to everyone.',
      '1.3 This line skips a number.',
      '2. DUTIES',
      '2.1 Everyone reports monthly.',
    ].join('\n');
    const res = splitIntoClauses([doc]);
    expect(res.clauses.map((c) => c.reference)).toEqual(['Clause 1.1', 'Clause 2.1']);
    expect(res.clauses[0]!.text).toBe('This applies to everyone. 1.3 This line skips a number.');
    expect(res.confidence).toBe('low');
    expect(res.issues).toContain('out_of_sequence');
  });

  it('drops a table of contents written without dot leaders', () => {
    const doc = [
      '1. SCOPE 2',
      '2. DUTIES 3',
      '1. SCOPE',
      '1.1 This applies to everyone.',
      '2. DUTIES',
      '2.1 Everyone reports monthly.',
    ].join('\n');
    const res = splitIntoClauses([doc]);
    expect(res.clauses.map((c) => [c.reference, c.heading])).toEqual([
      ['Clause 1.1', 'SCOPE'],
      ['Clause 2.1', 'DUTIES'],
    ]);
  });

  it('keeps the Pasal reading for regulations', () => {
    const res = splitIntoClauses(['Pasal 1\nSatu.\nPasal 2\n(1) Dua.\n(2) Tiga.']);
    expect(res.structure).toBe('articles');
    expect(res.clauses.map((c) => c.reference)).toEqual([
      'Pasal 1',
      'Pasal 2 ayat (1)',
      'Pasal 2 ayat (2)',
    ]);
  });

  it('still reports none for a letter', () => {
    const res = splitIntoClauses(['Dengan hormat,\nKami sampaikan bahwa ...\nHormat kami,']);
    expect(res.structure).toBe('articles');
    expect(res.confidence).toBe('none');
    expect(res.issues).toEqual(['no_articles']);
  });

  it('is deterministic', () => {
    expect(splitIntoClauses([CONTRACT_P1, CONTRACT_P2, CONTRACT_P3])).toEqual(r);
  });
});
