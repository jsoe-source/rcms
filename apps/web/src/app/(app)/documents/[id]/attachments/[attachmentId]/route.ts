import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { attachmentDownloadUrl } from '@/lib/documents/attachments';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';

export const dynamic = 'force-dynamic';

/** Checks access, then redirects to a 60-second signed link for the attachment (R8.3). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; attachmentId: string }> },
) {
  const session = await requirePermission('obligation.read');
  const { id, attachmentId } = await params;
  const url = await attachmentDownloadUrl(
    getDb(),
    createSupabaseStorage(),
    session.tenantId,
    id,
    attachmentId,
  );
  if (!url) return new NextResponse('Not found', { status: 404 });
  return NextResponse.redirect(url, { headers: { 'Cache-Control': 'no-store' } });
}
