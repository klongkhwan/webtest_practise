import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  // 1. Bypass all API routes - they perform their own authentication and authorization
  if (pathname.startsWith('/api/')) {
    return NextResponse.next({ request });
  }

  const isProtectedRoute = 
    pathname.startsWith('/dashboard') || 
    pathname.startsWith('/courses') ||
    pathname.startsWith('/lessons') ||
    pathname.startsWith('/quiz') ||
    pathname.startsWith('/profile') ||
    pathname.startsWith('/instructor') ||
    pathname.startsWith('/admin') ||
    pathname.startsWith('/certificates');

  const isAuthPage = pathname === '/login' || pathname === '/register';

  // 2. Bypass public pages completely without auth calls (e.g. landing page, api docs)
  if (!isProtectedRoute && !isAuthPage) {
    return NextResponse.next({ request });
  }

  const allCookies = request.cookies.getAll();
  const hasAuthCookie = allCookies.some(c => c.name.includes('-auth-token'));

  // 3. Fast-path: If no auth cookie exists, skip remote Supabase calls completely
  if (!hasAuthCookie) {
    if (isProtectedRoute) {
      return NextResponse.redirect(new URL('/login', request.url));
    }
    return NextResponse.next({ request });
  }

  // Helper to parse session from Supabase cookies
  function parseSessionCookie(cookieList: Array<{ name: string; value: string }>) {
    const authCookies = cookieList
      .filter(c => c.name.includes('-auth-token'))
      .sort((a, b) => a.name.localeCompare(b.name));

    if (authCookies.length === 0) return null;

    let combined = authCookies.map(c => c.value).join('');
    if (combined.startsWith('base64-')) {
      try {
        combined = Buffer.from(combined.slice(7), 'base64').toString('utf8');
      } catch {
        return null;
      }
    }

    try {
      return JSON.parse(combined);
    } catch {
      return null;
    }
  }

  const session = parseSessionCookie(allCookies);
  const nowSec = Math.floor(Date.now() / 1000);

  // Fast-path: Unexpired session with active user - bypass remote Supabase auth call
  if (session?.user && session?.expires_at && session.expires_at > nowSec + 60) {
    if (isAuthPage) {
      return NextResponse.redirect(new URL('/dashboard', request.url));
    }
    return NextResponse.next({ request });
  }

  // 4. Session near expiry or cold: validate / refresh session with Supabase
  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: Array<{ name: string; value: string; options: object }>) {
        cookiesToSet.forEach(({ name, value, options }: { name: string; value: string; options: object }) => {
          request.cookies.set(name, value);
          supabaseResponse.cookies.set(name, value, options);
        });
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (isProtectedRoute && !user) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  if (isAuthPage && user) {
    return NextResponse.redirect(new URL('/dashboard', request.url));
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    '/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff|woff2)$).*)',
  ],
};
