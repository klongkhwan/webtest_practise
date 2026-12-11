import { NextRequest, NextResponse } from 'next/server';
import { readJsonBody, supabaseAdmin } from '@/lib/supabase/server';

export async function POST(request: NextRequest) {
  try {
    const body = await readJsonBody(request);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const { auth_id, email, full_name, phone } = body;

    // Validate required fields
    if (!auth_id || !email || !full_name) {
      return NextResponse.json(
        { error: 'Missing required fields: auth_id, email, full_name' },
        { status: 400 }
      );
    }

    if (typeof auth_id !== 'string' || typeof email !== 'string' || typeof full_name !== 'string') {
      return NextResponse.json({ error: 'Invalid input' }, { status: 400 });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const normalizedName = full_name.trim();
    if (normalizedName.length < 2 || normalizedName.length > 100) {
      return NextResponse.json({ error: 'full_name must be 2-100 characters' }, { status: 400 });
    }

    // The auth account must exist and belong to the email being registered.
    // This stops callers from attaching a profile to someone else's auth account.
    const { data: authLookup, error: authLookupError } = await supabaseAdmin!.auth.admin.getUserById(auth_id);
    if (authLookupError || !authLookup?.user) {
      return NextResponse.json({ error: 'Auth account not found' }, { status: 400 });
    }
    if ((authLookup.user.email || '').toLowerCase() !== normalizedEmail) {
      return NextResponse.json({ error: 'Email does not match auth account' }, { status: 400 });
    }

    // Create user profile in database.
    // Role is always STUDENT on self-registration: privileged roles are granted by an admin only.
    const { data: user, error: userError } = await supabaseAdmin!
      .from('users')
      .insert({
        auth_id,
        email: normalizedEmail,
        phone: typeof phone === 'string' && phone.trim() ? phone.trim() : null,
        full_name: normalizedName,
        role: 'STUDENT',
        is_phone_verified: false,
      })
      .select()
      .single();

    if (userError) {
      console.error('Profile creation error:', userError);
      if (userError.code === '23505') {
        const detail = `${userError.message} ${userError.details ?? ''}`;
        if (detail.includes('phone')) {
          return NextResponse.json({ error: 'Phone number is already in use' }, { status: 409 });
        }
        return NextResponse.json({ error: 'Profile already exists for this account' }, { status: 409 });
      }
      return NextResponse.json({ error: 'Failed to create profile' }, { status: 500 });
    }

    return NextResponse.json({
      message: 'Registration successful',
      user,
    }, { status: 201 });
  } catch (error) {
    console.error('Register error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
