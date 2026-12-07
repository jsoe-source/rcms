import { createServerClient } from '@supabase/ssr';
import { type NextRequest, NextResponse } from 'next/server';
import { supabaseEnv } from '../env';

/** Paths reachable without a session: exact pages, plus everything under a few folders. */
const PUBLIC_PATHS = ['/login', '/api/health'];
const PUBLIC_FOLDERS = ['/auth/', '/api/jobs/'];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.includes(pathname) || PUBLIC_FOLDERS.some((f) => pathname.startsWith(f));
}

/** Machine endpoints that never use a user session, so they skip Supabase Auth entirely. */
export function isSessionlessPath(pathname: string): boolean {
  return pathname === '/api/health' || pathname.startsWith('/api/jobs/');
}

/**
 * Refreshes the Supabase session cookie on every request and sends signed-out
 * visitors to /login. Authorization (membership, role) happens in the app.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  if (isSessionlessPath(request.nextUrl.pathname)) return response;

  let url: string;
  let key: string;
  try {
    ({ url, key } = supabaseEnv());
  } catch (error) {
    // A missing setting should say so, not surface as a bare 500 on every page.
    console.error(error instanceof Error ? error.message : error);
    return new NextResponse('Sign-in is not configured on this deployment.', { status: 503 });
  }

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet)
          response.cookies.set(name, value, options);
        for (const [header, value] of Object.entries(headers ?? {}))
          response.headers.set(header, value);
      },
    },
  });

  // getClaims() verifies the JWT; do not put code between client creation and this call.
  const { data } = await supabase.auth.getClaims();

  if (!data?.claims && !isPublicPath(request.nextUrl.pathname)) {
    const login = request.nextUrl.clone();
    login.pathname = '/login';
    login.search = '';
    return NextResponse.redirect(login);
  }
  return response;
}
