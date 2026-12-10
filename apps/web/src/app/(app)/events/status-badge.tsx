const STYLES: Record<string, string> = {
  open: 'bg-sky-50 text-sky-800',
  waiting_regulator: 'bg-amber-50 text-amber-800',
  closed: 'bg-slate-100 text-slate-600',
};

/** A regulatory event's status as a small badge (S5.1). */
export function EventStatusBadge({ status, label }: { status: string; label: string }) {
  return (
    <span className={`rounded px-2 py-0.5 text-xs font-medium ${STYLES[status] ?? ''}`}>
      {label}
    </span>
  );
}
