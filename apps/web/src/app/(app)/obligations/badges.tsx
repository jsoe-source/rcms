import type { ObligationStatus, RiskRating } from '@rcms/core';

const STATUS: Record<ObligationStatus, string> = {
  draft: 'bg-slate-100 text-slate-700',
  active: 'bg-emerald-50 text-emerald-800',
  retired: 'bg-slate-100 text-slate-500 line-through',
};
const RISK: Record<RiskRating, string> = {
  low: 'bg-slate-100 text-slate-700',
  medium: 'bg-sky-50 text-sky-800',
  high: 'bg-amber-50 text-amber-800',
  critical: 'bg-red-50 text-red-800',
};

export function StatusBadge({ status, label }: { status: ObligationStatus; label: string }) {
  return (
    <span className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS[status]}`}>{label}</span>
  );
}

export function RiskBadge({ risk, label }: { risk: RiskRating; label: string }) {
  return <span className={`rounded px-2 py-0.5 text-xs font-medium ${RISK[risk]}`}>{label}</span>;
}
