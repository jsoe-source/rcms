/**
 * Evidence pack rules (S6.3, docs/modules/evidence-pack.md, ADR 0043): which
 * period a pack may cover, how big it may get, and how files are named inside
 * the ZIP. Pure functions so the limits and names are the same on screen, in
 * the download and in tests.
 */
import { addDays, compareCivilDates, isCivilDate, type CivilDate } from './deadlines/civil-date';

/** Longest period one pack covers, in days (a full year, leap years included). */
export const EVIDENCE_PACK_MAX_DAYS = 366;
/** Most deadlines one pack holds. */
export const EVIDENCE_PACK_MAX_DEADLINES = 1_000;
/** Most evidence bytes one pack holds (250 MB), so the download fits in one server run. */
export const EVIDENCE_PACK_MAX_BYTES = 250 * 1024 * 1024;

export type PackPeriodProblem = 'invalid' | 'order' | 'too_long';

export type PackPeriod =
  | { ok: true; from: CivilDate; to: CivilDate }
  | { ok: false; problem: PackPeriodProblem; from: CivilDate; to: CivilDate };

/** Days from `from` to `to`, both included. */
export function periodDays(from: CivilDate, to: CivilDate): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.round(ms / 86_400_000) + 1;
}

/**
 * The due-date period a pack covers. With no dates it covers the last 90 days
 * up to today (Jakarta). A malformed, reversed or over-long period is reported,
 * never silently changed, so the person sees what they asked for.
 */
export function parsePackPeriod(
  rawFrom: string | undefined,
  rawTo: string | undefined,
  today: CivilDate,
): PackPeriod {
  const from = rawFrom?.trim() || addDays(today, -89);
  const to = rawTo?.trim() || today;
  if (!isCivilDate(from) || !isCivilDate(to)) return { ok: false, problem: 'invalid', from, to };
  if (compareCivilDates(from, to) > 0) return { ok: false, problem: 'order', from, to };
  if (periodDays(from, to) > EVIDENCE_PACK_MAX_DAYS) {
    return { ok: false, problem: 'too_long', from, to };
  }
  return { ok: true, from, to };
}

export const PACK_PRESETS = ['last90', 'lastQuarter', 'thisYear', 'lastYear'] as const;
export type PackPreset = (typeof PACK_PRESETS)[number];

/** Ready-made pack periods for the auditor's home page (S6.4); each fits one pack. */
export function packPresets(
  today: CivilDate,
): { key: PackPreset; from: CivilDate; to: CivilDate }[] {
  const year = Number(today.slice(0, 4));
  const quarterMonth = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1;
  const thisQuarter = `${year}-${String(quarterMonth).padStart(2, '0')}-01`;
  const quarterEnd = addDays(thisQuarter, -1);
  const quarterStart = `${quarterEnd.slice(0, 4)}-${String(Number(quarterEnd.slice(5, 7)) - 2).padStart(2, '0')}-01`;
  return [
    { key: 'last90', from: addDays(today, -89), to: today },
    { key: 'lastQuarter', from: quarterStart, to: quarterEnd },
    { key: 'thisYear', from: `${year}-01-01`, to: today },
    { key: 'lastYear', from: `${year - 1}-01-01`, to: `${year - 1}-12-31` },
  ];
}

export type PackSizeProblem = 'too_many_deadlines' | 'too_large';

/** Why a pack is too big to build, or null when it fits. */
export function packSizeProblem(deadlines: number, bytes: number): PackSizeProblem | null {
  if (deadlines > EVIDENCE_PACK_MAX_DEADLINES) return 'too_many_deadlines';
  if (bytes > EVIDENCE_PACK_MAX_BYTES) return 'too_large';
  return null;
}

const MAX_NAME = 120;

/**
 * A file or folder name that is safe in a ZIP on Windows, macOS and Linux:
 * no path separators, reserved characters or control characters, no leading
 * dots, and at most 120 characters with the extension kept.
 */
export function zipSafeName(raw: string, fallback = 'file'): string {
  const cleaned = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s-]+/, '')
    .replace(/[.\s]+$/, '');
  const name = cleaned || fallback;
  if (name.length <= MAX_NAME) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : '';
  return name.slice(0, MAX_NAME - ext.length).trimEnd() + ext;
}

/**
 * Hands out unique paths inside a ZIP: a second "report.pdf" in the same
 * folder becomes "report (2).pdf". Comparison ignores case, because Windows
 * and macOS would otherwise overwrite one file with the other on unzip.
 */
export class ZipPaths {
  private readonly used = new Set<string>();

  take(folder: string, name: string): string {
    const prefix = folder ? `${folder}/` : '';
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let n = 1; ; n++) {
      const path = `${prefix}${n === 1 ? name : `${stem} (${n})${ext}`}`;
      const key = path.toLowerCase();
      if (!this.used.has(key)) {
        this.used.add(key);
        return path;
      }
    }
  }
}

/** The folder for one deadline: obligation code and due date (or nominal date when undated). */
export function deadlineFolder(
  obligationCode: string,
  dueOn: CivilDate | null,
  nominalOn: CivilDate,
) {
  return `${obligationCode}_${dueOn ?? `${nominalOn}-undated`}`;
}
