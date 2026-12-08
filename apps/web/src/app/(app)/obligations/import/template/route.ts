import { csvField, IMPORT_TEMPLATE_ROWS } from '@rcms/core';
import { requirePermission } from '@/lib/authorize';

/** The import template: the header and two placeholder rows, UTF-8 with a BOM so Excel reads it. */
export async function GET() {
  await requirePermission('obligation.write');
  const body = IMPORT_TEMPLATE_ROWS.map((row) => row.map((v) => csvField(v)).join(',')).join(
    '\r\n',
  );
  return new Response(`\uFEFF${body}\r\n`, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="rcms-obligations-template.csv"',
      'cache-control': 'no-store',
    },
  });
}
