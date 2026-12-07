import {
  createHolidayCalendar,
  type CollectiveLeavePolicy,
  type HolidayCalendar,
  type HolidayEntry,
  type HolidayList,
} from './holidays';

/**
 * Indonesian national holidays (hari libur nasional) and collective leave
 * (cuti bersama), copied from the three-minister joint decrees (SKB Menteri
 * Agama, Menteri Ketenagakerjaan, Menteri PANRB) as published by the Ministry of
 * State Secretariat. The government can amend a year's decree; when it does,
 * update this file from the amending decree and cite it in `years`.
 *
 * Years not listed here are not covered: the engine reports "calendar_missing"
 * instead of treating their weekdays as working days.
 */
const NH = 'national_holiday' as const;
const CL = 'collective_leave' as const;

const entries2026: HolidayEntry[] = [
  { date: '2026-01-01', kind: NH, name: 'Tahun Baru 2026 Masehi' },
  { date: '2026-01-16', kind: NH, name: 'Isra Mikraj Nabi Muhammad SAW' },
  { date: '2026-02-16', kind: CL, name: 'Cuti Bersama Tahun Baru Imlek 2577 Kongzili' },
  { date: '2026-02-17', kind: NH, name: 'Tahun Baru Imlek 2577 Kongzili' },
  { date: '2026-03-18', kind: CL, name: 'Cuti Bersama Hari Suci Nyepi (Tahun Baru Saka 1948)' },
  { date: '2026-03-19', kind: NH, name: 'Hari Suci Nyepi (Tahun Baru Saka 1948)' },
  { date: '2026-03-20', kind: CL, name: 'Cuti Bersama Idulfitri 1447 H' },
  { date: '2026-03-21', kind: NH, name: 'Idulfitri 1447 H' },
  { date: '2026-03-22', kind: NH, name: 'Idulfitri 1447 H' },
  { date: '2026-03-23', kind: CL, name: 'Cuti Bersama Idulfitri 1447 H' },
  { date: '2026-03-24', kind: CL, name: 'Cuti Bersama Idulfitri 1447 H' },
  { date: '2026-04-03', kind: NH, name: 'Wafat Yesus Kristus' },
  { date: '2026-04-05', kind: NH, name: 'Kebangkitan Yesus Kristus (Paskah)' },
  { date: '2026-05-01', kind: NH, name: 'Hari Buruh Internasional' },
  { date: '2026-05-14', kind: NH, name: 'Kenaikan Yesus Kristus' },
  { date: '2026-05-15', kind: CL, name: 'Cuti Bersama Kenaikan Yesus Kristus' },
  { date: '2026-05-27', kind: NH, name: 'Iduladha 1447 H' },
  { date: '2026-05-28', kind: CL, name: 'Cuti Bersama Iduladha 1447 H' },
  { date: '2026-05-31', kind: NH, name: 'Hari Raya Waisak 2570 BE' },
  { date: '2026-06-01', kind: NH, name: 'Hari Lahir Pancasila' },
  { date: '2026-06-16', kind: NH, name: '1 Muharam Tahun Baru Islam 1448 H' },
  { date: '2026-08-17', kind: NH, name: 'Proklamasi Kemerdekaan' },
  { date: '2026-08-25', kind: NH, name: 'Maulid Nabi Muhammad SAW' },
  { date: '2026-12-24', kind: CL, name: 'Cuti Bersama Kelahiran Yesus Kristus' },
  { date: '2026-12-25', kind: NH, name: 'Kelahiran Yesus Kristus' },
];

const entries2027: HolidayEntry[] = [
  { date: '2027-01-01', kind: NH, name: 'Tahun Baru 2027 Masehi' },
  { date: '2027-01-05', kind: NH, name: 'Isra Mikraj Nabi Muhammad SAW 1448 H' },
  { date: '2027-02-05', kind: CL, name: 'Cuti Bersama Tahun Baru Imlek 2578 Kongzili' },
  { date: '2027-02-06', kind: NH, name: 'Tahun Baru Imlek 2578 Kongzili' },
  { date: '2027-03-08', kind: NH, name: 'Hari Suci Nyepi (Tahun Baru Saka 1949)' },
  { date: '2027-03-09', kind: CL, name: 'Cuti Bersama Idulfitri 1448 H' },
  { date: '2027-03-10', kind: NH, name: 'Idulfitri 1448 H' },
  { date: '2027-03-11', kind: NH, name: 'Idulfitri 1448 H' },
  { date: '2027-03-12', kind: CL, name: 'Cuti Bersama Idulfitri 1448 H' },
  { date: '2027-03-15', kind: CL, name: 'Cuti Bersama Idulfitri 1448 H' },
  { date: '2027-03-25', kind: CL, name: 'Cuti Bersama Wafat Yesus Kristus' },
  { date: '2027-03-26', kind: NH, name: 'Wafat Yesus Kristus' },
  { date: '2027-03-28', kind: NH, name: 'Kebangkitan Yesus Kristus (Paskah)' },
  { date: '2027-05-01', kind: NH, name: 'Hari Buruh Internasional' },
  { date: '2027-05-06', kind: NH, name: 'Kenaikan Yesus Kristus' },
  { date: '2027-05-17', kind: NH, name: 'Iduladha 1448 H' },
  { date: '2027-05-18', kind: CL, name: 'Cuti Bersama Iduladha 1448 H' },
  { date: '2027-05-19', kind: CL, name: 'Cuti Bersama Hari Raya Waisak 2571 BE' },
  { date: '2027-05-20', kind: NH, name: 'Hari Raya Waisak 2571 BE' },
  { date: '2027-06-01', kind: NH, name: 'Hari Lahir Pancasila' },
  { date: '2027-06-06', kind: NH, name: '1 Muharam Tahun Baru Islam 1449 H' },
  { date: '2027-08-15', kind: NH, name: 'Maulid Nabi Muhammad SAW' },
  { date: '2027-08-17', kind: NH, name: 'Proklamasi Kemerdekaan' },
  { date: '2027-12-24', kind: CL, name: 'Cuti Bersama Kelahiran Yesus Kristus' },
  { date: '2027-12-25', kind: NH, name: 'Kelahiran Yesus Kristus' },
  // Isra Mikraj falls twice in 2027 because the Hijri year is shorter (1448 H and 1449 H).
  { date: '2027-12-26', kind: NH, name: 'Isra Mikraj Nabi Muhammad SAW 1449 H' },
];

export const INDONESIA_HOLIDAYS: HolidayList = {
  years: [
    {
      year: 2026,
      decree:
        'SKB Menteri Agama No. 1497/2025, Menteri Ketenagakerjaan No. 2/2025, Menteri PANRB No. 5/2025 (19 September 2025)',
      url: 'https://www.setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2026',
    },
    {
      year: 2027,
      decree:
        'SKB Menteri Agama No. 1205/2026, Menteri Ketenagakerjaan No. 3/2026, Menteri PANRB No. 2/2026 (15 September 2026)',
      url: 'https://setneg.go.id/baca/index/inilah_skb_3_menteri_libur_nasional_dan_cuti_bersama_2027',
    },
  ],
  entries: [...entries2026, ...entries2027],
};

const calendars = {
  non_business_day: createHolidayCalendar(INDONESIA_HOLIDAYS, 'non_business_day'),
  business_day: createHolidayCalendar(INDONESIA_HOLIDAYS, 'business_day'),
};
/** Covers no year: every weekday is "unknown", so a business-day rule cannot be applied. */
const unknownCalendar = createHolidayCalendar({ years: [], entries: [] }, 'business_day');

/**
 * The calendar for a company's cuti bersama choice. Without a choice, only the
 * "keep" rule can produce due dates; other rules report "calendar_missing".
 */
export function indonesiaCalendar(policy: CollectiveLeavePolicy | null): HolidayCalendar {
  return policy ? calendars[policy] : unknownCalendar;
}
