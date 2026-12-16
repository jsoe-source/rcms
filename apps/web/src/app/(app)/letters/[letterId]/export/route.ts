import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { renderDocx, renderPdf } from '@/lib/letters/export';
import { getLetter } from '@/lib/letters/outgoing';

export const dynamic = 'force-dynamic';

const safeName = (s: string) =>
  s
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'letter';

/**
 * Downloads a letter as DOCX or PDF (S8.2). A draft is marked as a draft; a
 * final letter carries its number and date. RCMS never sends the letter.
 */
export async function GET(request: Request, { params }: { params: Promise<{ letterId: string }> }) {
  const session = await requirePermission('obligation.read');
  const { letterId } = await params;
  const format = new URL(request.url).searchParams.get('format') === 'pdf' ? 'pdf' : 'docx';
  const found = await getLetter(getDb(), session.tenantId, letterId);
  if (!found?.layout || !found.template) return new NextResponse('Not found', { status: 404 });
  const draft = found.letter.status !== 'final';
  const options = { draft, logo: found.template.logo };
  const base = safeName(
    draft ? `draft-${found.letter.subject}` : (found.letter.letterNumber ?? found.letter.subject),
  );
  const bytes =
    format === 'pdf'
      ? await renderPdf(found.layout, options)
      : new Uint8Array(await renderDocx(found.layout, options));
  return new NextResponse(bytes as BodyInit, {
    headers: {
      'Content-Type':
        format === 'pdf'
          ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': `attachment; filename="${base}.${format}"`,
      'Cache-Control': 'no-store',
    },
  });
}
