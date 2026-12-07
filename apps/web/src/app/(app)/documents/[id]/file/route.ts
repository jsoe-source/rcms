import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { documentDownloadUrl } from '@/lib/documents/service';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';

export const dynamic = 'force-dynamic';

/** Checks access, then redirects to a 60-second signed link for the file. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('obligation.read');
  const { id } = await params;
  const url = await documentDownloadUrl(getDb(), createSupabaseStorage(), session.tenantId, id);
  if (!url) return new NextResponse('Not found', { status: 404 });
  return NextResponse.redirect(url, { headers: { 'Cache-Control': 'no-store' } });
}
