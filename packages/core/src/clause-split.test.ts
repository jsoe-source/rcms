import { describe, expect, it } from 'vitest';
import {
  cutAtAnchors,
  MAX_CLAUSE_CHARS,
  sameClauseReference,
  splitIntoClauses,
} from './clause-split';

// A made-up regulation in the usual Indonesian layout. Numbers are placeholders.
const PAGE_1 = `PERATURAN [CONTOH]
NOMOR [X] TAHUN [Y]
TENTANG
PELAPORAN BERKALA
Menimbang : a. bahwa untuk ...
Mengingat : 1. Undang-Undang Nomor [X] ...
MEMUTUSKAN:
Menetapkan : PERATURAN TENTANG PELAPORAN BERKALA.
BAB I
KETENTUAN UMUM
Pasal 1
Dalam Peraturan ini yang dimaksud dengan:
1. Perusahaan adalah badan usaha yang
diawasi.
2. Laporan adalah dokumen yang wajib
disampaikan.`;

const PAGE_2 = `- 2 -
BAB II
KEWAJIBAN PELAPORAN
Bagian Kesatu
Laporan Bulanan
Pasal 2
(1) Perusahaan wajib menyampaikan laporan bulanan
paling lambat tanggal 15 bulan berikutnya.
(2) Laporan sebagaimana dimaksud pada ayat (1) disampaikan
secara daring.
Pasal 2A
Perusahaan menyimpan salinan laporan masing-
masing selama 5 tahun.
Bagian Kedua
Laporan Tahunan
Pasal 3
Perusahaan wajib menyampaikan laporan tahunan.`;

const PAGE_3 = `- 3 -
BAB III
KETENTUAN PENUTUP
Pasal 4
Peraturan ini mulai berlaku pada tanggal diundangkan.
Ditetapkan di Jakarta
pada tanggal [tanggal]
PENJELASAN
ATAS
PERATURAN [CONTOH]
I. UMUM
Penjelasan umum ...
II. PASAL DEMI PASAL
Pasal 1
Cukup jelas.
Pasal 2
Ayat (1)
Yang dimaksud dengan "daring" adalah melalui sistem pelaporan.
Pasal 3
Cukup jelas.`;

describe('splitIntoClauses', () => {
  const result = splitIntoClauses([PAGE_1, PAGE_2, PAGE_3]);
  const refs = result.clauses.map((c) => c.reference);

  it('splits articles and ayat, skipping the preamble', () => {
    expect(refs).toEqual([
      'Pasal 1',
      'Pasal 2 ayat (1)',
      'Pasal 2 ayat (2)',
      'Pasal 2A',
      'Pasal 3',
      'Pasal 4',
      'Penjelasan Pasal 2',
    ]);
    expect(result.confidence).toBe('high');
    expect(result.issues).toEqual([]);
  });

  it('keeps chapter and part headings and the page each clause starts on', () => {
    const ayat1 = result.clauses[1]!;
    expect(ayat1.heading).toBe('BAB II KEWAJIBAN PELAPORAN › Bagian Kesatu Laporan Bulanan');
    expect(ayat1.page).toBe(2);
    expect(ayat1.text).toBe(
      'Perusahaan wajib menyampaikan laporan bulanan paling lambat tanggal 15 bulan berikutnya.',
    );
    expect(result.clauses[0]!.heading).toBe('BAB I KETENTUAN UMUM');
    expect(result.clauses[4]!.heading).toBe(
      'BAB II KEWAJIBAN PELAPORAN › Bagian Kedua Laporan Tahunan',
    );
  });

  it('joins wrapped lines, keeps list items apart and drops page numbers', () => {
    expect(result.clauses[0]!.text).toBe(
      'Dalam Peraturan ini yang dimaksud dengan:\n1. Perusahaan adalah badan usaha yang diawasi.\n2. Laporan adalah dokumen yang wajib disampaikan.',
    );
    expect(result.clauses[3]!.text).toBe(
      'Perusahaan menyimpan salinan laporan masing-masing selama 5 tahun.',
    );
    expect(result.clauses.some((c) => c.text.includes('- 2 -'))).toBe(false);
  });

  it('stops the body at the signature block and skips "Cukup jelas" elucidation', () => {
    expect(result.clauses[5]!.text).toBe('Peraturan ini mulai berlaku pada tanggal diundangkan.');
    expect(result.clauses[6]!.text).toContain('daring');
  });

  it('leaves an out-of-order article line as text and lowers confidence', () => {
    const r = splitIntoClauses([
      'Pasal 1\nSatu.\nPasal 2\nDua, sebagaimana dimaksud dalam\nPasal 7\nberlaku.\nPasal 3\nTiga.',
    ]);
    expect(r.clauses.map((c) => c.reference)).toEqual(['Pasal 1', 'Pasal 2', 'Pasal 3']);
    expect(r.clauses[1]!.text).toBe('Dua, sebagaimana dimaksud dalam Pasal 7 berlaku.');
    expect(r.confidence).toBe('low');
    expect(r.issues).toContain('out_of_sequence');
  });

  it('treats a "(3)" without a "(1)" as text, not ayat', () => {
    const r = splitIntoClauses(['Pasal 1\nLihat\n(3) huruf b.\nPasal 2\nDua.']);
    expect(r.clauses.map((c) => c.reference)).toEqual(['Pasal 1', 'Pasal 2']);
  });

  it('reports none when there are no articles (a letter, for example)', () => {
    const r = splitIntoClauses(['Dengan hormat,\nKami sampaikan bahwa ...\nHormat kami,']);
    expect(r.clauses).toEqual([]);
    expect(r.confidence).toBe('none');
    expect(r.issues).toEqual(['no_articles']);
  });

  it('splits an amending regulation by its numbered changes', () => {
    const r = splitIntoClauses([
      [
        'Pasal I',
        'Beberapa ketentuan dalam Peraturan [X] diubah sebagai berikut:',
        '1. Ketentuan Pasal 5 diubah sehingga berbunyi sebagai berikut:',
        'Pasal 5',
        '(1) Perusahaan wajib melapor.',
        '2. Di antara Pasal 6 dan Pasal 7 disisipkan 1 (satu) pasal, yakni Pasal 6A',
        'Pasal 6A',
        'Perusahaan wajib mengumumkan.',
        'Pasal II',
        'Peraturan ini mulai berlaku pada tanggal diundangkan.',
      ].join('\n'),
    ]);
    expect(r.clauses.map((c) => c.reference)).toEqual([
      'Pasal I',
      'Pasal I angka 1',
      'Pasal I angka 2',
      'Pasal II',
    ]);
    expect(r.clauses[1]!.text).toContain('Pasal 5');
    expect(r.issues).toContain('amending_regulation');
  });

  it('reads contract articles with titles and English articles', () => {
    const r = splitIntoClauses([
      'PERJANJIAN\nPasal 1\nDEFINISI\nIstilah dalam perjanjian ini ...\nPasal 2 - JANGKA WAKTU\nPerjanjian berlaku 2 tahun.',
    ]);
    expect(r.clauses.map((c) => [c.reference, c.heading])).toEqual([
      ['Pasal 1', 'DEFINISI'],
      ['Pasal 2', 'JANGKA WAKTU'],
    ]);
    const en = splitIntoClauses([
      'ARTICLE 1\nThe Bank shall:\n(1) report; and\n(2) keep records.\nArticle 2\nEnd.',
    ]);
    expect(en.clauses.map((c) => c.reference)).toEqual([
      'Article 1',
      'Article 1(1)',
      'Article 1(2)',
      'Article 2',
    ]);
    // Text before the first numbered paragraph stays as its own clause.
    expect(en.clauses[0]!.text).toBe('The Bank shall:');
    expect(en.clauses[1]!.text).toBe('report; and');
  });

  it('cuts an article longer than a clause may be into parts', () => {
    const long = Array.from(
      { length: 2_000 },
      (_, i) => `Baris ke-${i} dari definisi panjang.`,
    ).join('\n');
    const r = splitIntoClauses([`Pasal 1\n${long}\nPasal 2\nDua.`]);
    const parts = r.clauses.filter((c) => c.reference.startsWith('Pasal 1 ('));
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((c) => c.text.length <= MAX_CLAUSE_CHARS)).toBe(true);
    expect(r.issues).toContain('long_article_cut');
  });

  it('is deterministic', () => {
    expect(splitIntoClauses([PAGE_1, PAGE_2, PAGE_3])).toEqual(result);
  });
});

describe('sameClauseReference', () => {
  it('ignores case and spacing', () => {
    expect(sameClauseReference('Pasal 2 ayat (1)', 'pasal 2  ayat(1)')).toBe(true);
    expect(sameClauseReference('Pasal 2', 'Pasal 2A')).toBe(false);
  });
});

describe('cutAtAnchors', () => {
  const pages = [
    'PERJANJIAN KERJA SAMA\nSatu. Para pihak sepakat\nbekerja sama.',
    'Dua. Biaya dibayar\nsetiap bulan. Tiga. Selesai.',
  ];

  it('cuts the document text at each anchor, in order, keeping pages', () => {
    const r = cutAtAnchors(pages, [
      { reference: 'Bagian 1', heading: 'Kerja sama', startsWith: 'Satu. Para pihak' },
      { reference: 'Bagian 2', heading: null, startsWith: 'dua.  biaya dibayar' },
      { reference: 'Bagian 9', heading: null, startsWith: 'Tidak ada di dokumen' },
      { reference: 'Bagian 3', heading: null, startsWith: 'Tiga.' },
    ]);
    expect(r.clauses).toEqual([
      {
        reference: 'Bagian 1',
        heading: 'Kerja sama',
        text: 'Satu. Para pihak sepakat bekerja sama.',
        page: 1,
      },
      { reference: 'Bagian 2', heading: null, text: 'Dua. Biaya dibayar setiap bulan.', page: 2 },
      { reference: 'Bagian 3', heading: null, text: 'Tiga. Selesai.', page: 2 },
    ]);
    expect(r.missing).toEqual(['Bagian 9']);
  });

  it('drops an anchor that only appears before the previous one', () => {
    const r = cutAtAnchors(pages, [
      { reference: 'B', heading: null, startsWith: 'Dua.' },
      { reference: 'A', heading: null, startsWith: 'Satu.' },
    ]);
    expect(r.clauses.map((c) => c.reference)).toEqual(['B']);
    expect(r.missing).toEqual(['A']);
  });
});
