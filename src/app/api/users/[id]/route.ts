import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser, getUserProfile, invalidateUserProfile, readJsonBody, supabaseAdmin } from '@/lib/supabase/server';

// GET /api/users/[id]
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    const authUser = await getAuthUser(request);
    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const currentUser = await getUserProfile(authUser.id);

    // Users can view their own profile, admins can view any
    if (!currentUser || (currentUser.id !== id && currentUser.role !== 'ADMIN')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { data: user, error } = await supabaseAdmin!
      .from('users')
      .select('*')
      .eq('id', id)
      .single();

    if (error || !user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    return NextResponse.json({ user });
  } catch (error) {
    console.error('User GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// PATCH /api/users/[id]
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    const authUser = await getAuthUser(request);
    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const currentUser = await getUserProfile(authUser.id);

    if (!currentUser) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Users can edit their own profile, admins can edit any + change roles
    const isSelf = currentUser.id === id;
    const isAdmin = currentUser.role === 'ADMIN';

    if (!isSelf && !isAdmin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = await readJsonBody(request);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    const allowedFields = isSelf && !isAdmin
      ? ['full_name', 'phone', 'avatar_url']
      : ['full_name', 'email', 'phone', 'avatar_url', 'role'];

    const updates: Record<string, unknown> = {};
    for (const field of allowedFields) {
      if (body[field] !== undefined) {
        updates[field] = body[field];
      }
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 });
    }

    // Validate values
    if ('role' in updates && !['STUDENT', 'INSTRUCTOR', 'ADMIN'].includes(updates.role as string)) {
      return NextResponse.json({ error: 'Invalid role' }, { status: 400 });
    }
    if ('role' in updates && isSelf && updates.role !== 'ADMIN') {
      // Prevent an admin from accidentally locking themselves out
      return NextResponse.json({ error: 'You cannot remove your own admin role' }, { status: 400 });
    }
    if ('full_name' in updates) {
      const name = typeof updates.full_name === 'string' ? updates.full_name.trim() : '';
      if (name.length < 2 || name.length > 100) {
        return NextResponse.json({ error: 'full_name must be 2-100 characters' }, { status: 400 });
      }
      updates.full_name = name;
    }
    if ('email' in updates && (typeof updates.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(updates.email))) {
      return NextResponse.json({ error: 'Invalid email' }, { status: 400 });
    }
    for (const field of ['phone', 'avatar_url']) {
      if (field in updates) {
        const value = updates[field];
        if (value !== null && typeof value !== 'string') {
          return NextResponse.json({ error: `Invalid ${field}` }, { status: 400 });
        }
        updates[field] = typeof value === 'string' && value.trim() ? value.trim() : null;
      }
    }

    const { data: updatedUser, error } = await supabaseAdmin!
      .from('users')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (error.code === '23505') {
        return NextResponse.json({ error: 'Email or phone is already in use' }, { status: 409 });
      }
      return NextResponse.json({ error: 'Failed to update user' }, { status: 500 });
    }

    if (updatedUser?.auth_id) {
      invalidateUserProfile(updatedUser.auth_id);
    }

    return NextResponse.json({ user: updatedUser });
  } catch (error) {
    console.error('User PATCH error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// DELETE /api/users/[id] (admin only)
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    const authUser = await getAuthUser(request);
    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const currentUser = await getUserProfile(authUser.id);

    if (!currentUser || currentUser.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (currentUser.id === id) {
      return NextResponse.json({ error: 'Cannot delete yourself' }, { status: 400 });
    }

    const { data: deleted, error } = await supabaseAdmin!
      .from('users')
      .delete()
      .eq('id', id)
      .select('auth_id')
      .maybeSingle();

    if (error) {
      console.error('Delete user error:', error);
      if (error.code === '23503') {
        return NextResponse.json({ error: 'User still owns courses; reassign or delete them first' }, { status: 409 });
      }
      return NextResponse.json({ error: 'Failed to delete user' }, { status: 500 });
    }

    if (!deleted) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    if (deleted.auth_id) {
      invalidateUserProfile(deleted.auth_id);
    }

    return NextResponse.json({ message: 'User deleted' });
  } catch (error) {
    console.error('User DELETE error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
