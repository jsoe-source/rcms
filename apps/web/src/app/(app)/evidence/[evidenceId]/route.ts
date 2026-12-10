import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';
import { evidenceDownloadUrl } from '@/lib/occurrences/evidence';

export const dynamic = 'force-dynamic';

/** Checks access, then redirects to a 60-second signed link for an evidence file (S3.4). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ evidenceId: string }> },
) {
  const session = await requirePermission('obligation.read');
  const { evidenceId } = await params;
  const url = await evidenceDownloadUrl(
    getDb(),
    createSupabaseStorage(),
    session.tenantId,
    evidenceId,
  );
  if (!url) return new NextResponse('Not found', { status: 404 });
  return NextResponse.redirect(url, { headers: { 'Cache-Control': 'no-store' } });
}
