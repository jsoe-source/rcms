import { type NextRequest, NextResponse } from 'next/server';
import { TENANT_COOKIE } from '@/lib/session';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export async function POST(request: NextRequest) {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  const target = request.nextUrl.clone();
  target.pathname = '/login';
  target.search = '';
  const response = NextResponse.redirect(target, { status: 303 });
  response.cookies.delete(TENANT_COOKIE);
  return response;
}
