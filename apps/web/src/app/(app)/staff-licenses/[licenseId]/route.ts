import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';
import { staffLicenseDownloadUrl } from '@/lib/people/service';

export const dynamic = 'force-dynamic';

/** Checks access, then redirects to a 60-second signed link for a staff license copy (S4.2). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ licenseId: string }> },
) {
  const session = await requirePermission('obligation.read');
  const { licenseId } = await params;
  const url = await staffLicenseDownloadUrl(
    getDb(),
    createSupabaseStorage(),
    session.tenantId,
    licenseId,
  );
  if (!url) return new NextResponse('Not found', { status: 404 });
  return NextResponse.redirect(url, { headers: { 'Cache-Control': 'no-store' } });
}
