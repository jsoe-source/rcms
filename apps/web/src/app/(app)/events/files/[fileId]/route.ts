import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';
import { eventFileDownloadUrl } from '@/lib/events/files';

export const dynamic = 'force-dynamic';

/** Checks access, then redirects to a 60-second signed link for an event file (S5.3). */
export async function GET(_request: Request, { params }: { params: Promise<{ fileId: string }> }) {
  const session = await requirePermission('obligation.read');
  const { fileId } = await params;
  const url = await eventFileDownloadUrl(
    getDb(),
    createSupabaseStorage(),
    session.tenantId,
    fileId,
  );
  if (!url) return new NextResponse('Not found', { status: 404 });
  return NextResponse.redirect(url, { headers: { 'Cache-Control': 'no-store' } });
}
