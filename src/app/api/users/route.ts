import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser, getUserProfile, supabaseAdmin } from '@/lib/supabase/server';

// GET /api/users - List users (admin only)
export async function GET(request: NextRequest) {
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Check admin role
    const currentUser = await getUserProfile(authUser.id);

    if (!currentUser || currentUser.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const rawPage = Number.parseInt(searchParams.get('page') || '1', 10);
    const rawLimit = Number.parseInt(searchParams.get('limit') || '20', 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 100) : 20;
    // Strip characters that have meaning in PostgREST filter syntax to prevent filter injection
    const search = (searchParams.get('search') || '').replace(/[,()*%\\"]/g, ' ').trim().slice(0, 100);
    const roleParam = (searchParams.get('role') || '').toUpperCase();
    const role = ['STUDENT', 'INSTRUCTOR', 'ADMIN'].includes(roleParam) ? roleParam : '';

    let query = supabaseAdmin!
      .from('users')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range((page - 1) * limit, page * limit - 1);

    if (search) {
      query = query.or(`full_name.ilike.%${search}%,email.ilike.%${search}%`);
    }
    if (role) {
      query = query.eq('role', role);
    }

    const { data: users, error, count } = await query;

    if (error) {
      return NextResponse.json({ error: 'Failed to fetch users' }, { status: 500 });
    }

    return NextResponse.json({
      users,
      total: count,
      page,
      limit,
    });
  } catch (error) {
    console.error('Users GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
