'use client';

import { useRouter } from 'next/navigation';

/** Rows per page; choosing a size opens page 1 of the list at that size. */
export function PageSizeSelect({
  size,
  hrefs,
  label,
}: {
  size: number;
  hrefs: Record<string, string>;
  label: string;
}) {
  const router = useRouter();
  return (
    <label className="ml-2 flex items-center gap-1 text-slate-600">
      {label}
      <select
        value={size}
        onChange={(e) => router.push(hrefs[e.target.value]!, { scroll: false })}
        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm"
      >
        {Object.keys(hrefs).map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </label>
  );
}
