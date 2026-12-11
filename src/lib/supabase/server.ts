import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { NextRequest } from 'next/server';
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

// In-memory caches for high performance (bounded to avoid unbounded memory growth)
const TOKEN_TTL_MS = 60_000;
const PROFILE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 1000;
const tokenCache = new Map<string, { user: any; expiresAt: number }>();
const profileCache = new Map<string, { profile: any; timestamp: number }>();

function setBounded<K, V>(map: Map<K, V>, key: K, value: V) {
  if (map.size >= MAX_CACHE_ENTRIES && !map.has(key)) {
    // Evict the oldest entry (Map preserves insertion order)
    const oldest = map.keys().next();
    if (!oldest.done) map.delete(oldest.value);
  }
  map.set(key, value);
}

// Verify an access token with Supabase Auth, caching successful lookups briefly.
// The token signature is always validated server-side by Supabase before it is trusted.
async function verifyAccessToken(token: string) {
  if (!token) return null;
  const cached = tokenCache.get(token);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.user;
  }
  if (cached) tokenCache.delete(token);

  const { data, error } = await supabaseAdmin!.auth.getUser(token);
  if (!error && data.user) {
    setBounded(tokenCache, token, { user: data.user, expiresAt: Date.now() + TOKEN_TTL_MS });
    return data.user;
  }
  return null;
}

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

// Get authenticated user from Authorization header or cookie session
export async function getAuthUser(request?: NextRequest) {
  // 1. Try Bearer token from Authorization header
  if (request) {
    const authHeader = request.headers.get('Authorization');
    if (authHeader !== null) {
      if (authHeader.startsWith('Bearer ')) {
        const token = authHeader.slice('Bearer '.length).trim();
        const user = await verifyAccessToken(token);
        if (user) return user;
      }
      // If an Authorization header is supplied but does not contain a valid Bearer token,
      // do not fall back to a cookie session; return null (unauthorized)
      return null;
    }
  }

  // 2. Fallback to cookie-based session (only if no Authorization header was supplied)
  const cookieStore = await cookies();
  const allCookies = cookieStore.getAll();
  const hasAuthCookie = allCookies.some(c => c.name.includes('-auth-token'));
  if (!hasAuthCookie) {
    return null;
  }

  // Fast-path: verify the cookie's access token (cached). The cookie is client-controlled,
  // so its embedded `user` object must never be trusted without verifying the token.
  const session = parseSessionCookie(allCookies);
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    typeof session?.access_token === 'string' &&
    session?.expires_at &&
    session.expires_at > nowSec + 60
  ) {
    const user = await verifyAccessToken(session.access_token);
    if (user) return user;
  }

  const supabase = await getServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (!error && data.user) {
    return data.user;
  }

  return null;
}

// Cached user profile getter - avoids redundant SELECT * FROM users on every API call
export async function getUserProfile(authId: string) {
  const cached = profileCache.get(authId);
  if (cached && Date.now() - cached.timestamp < PROFILE_TTL_MS) {
    return cached.profile;
  }

  const { data: user, error } = await supabaseAdmin!
    .from('users')
    .select('*')
    .eq('auth_id', authId)
    .single();

  if (!error && user) {
    setBounded(profileCache, authId, { profile: user, timestamp: Date.now() });
    return user;
  }

  return null;
}

// Invalidate user profile cache on updates
export function invalidateUserProfile(authId?: string) {
  if (authId) {
    profileCache.delete(authId);
  } else {
    profileCache.clear();
  }
}

// Returns true when the user may manage (edit/delete) the given course: its creator or an admin.
export async function canManageCourse(user: { id: string; role: string } | null, courseId: string | null | undefined) {
  if (!user || !courseId) return false;
  if (user.role === 'ADMIN') return true;
  const { data } = await supabaseAdmin!
    .from('courses')
    .select('created_by')
    .eq('id', courseId)
    .maybeSingle();
  return !!data && data.created_by === user.id;
}

// Resolves the course a quiz belongs to and checks the user may manage it.
export async function canManageQuiz(user: { id: string; role: string } | null, quizId: string | null | undefined) {
  if (!user || !quizId) return false;
  const { data } = await supabaseAdmin!
    .from('quizzes')
    .select('course_id')
    .eq('id', quizId)
    .maybeSingle();
  if (!data) return false;
  return canManageCourse(user, data.course_id);
}

// Resolves the quiz a question belongs to and checks the user may manage it.
export async function canManageQuestion(user: { id: string; role: string } | null, questionId: string | null | undefined) {
  if (!user || !questionId) return false;
  const { data } = await supabaseAdmin!
    .from('questions')
    .select('quiz_id')
    .eq('id', questionId)
    .maybeSingle();
  if (!data) return false;
  return canManageQuiz(user, data.quiz_id);
}

// Parse a JSON request body; returns undefined on malformed JSON so routes can answer 400.
export async function readJsonBody(request: Request): Promise<any | undefined> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

// Server client - ONLY use in Server Components/API Routes
export async function getServerClient() {
  const cookieStore = await cookies();

  return createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: Array<{ name: string; value: string; options: object }>) {
        try {
          cookiesToSet.forEach((cookie: { name: string; value: string; options: object }) => {
            cookieStore.set(cookie.name, cookie.value, cookie.options as any);
          });
        } catch (err) {
          console.error('Cookie set error in setAll:', err);
        }
      },
    },
  });
}

// Admin client - ONLY use in Server Components/API Routes
export const supabaseAdmin = supabaseServiceKey
  ? createClient(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    })
  : null;
