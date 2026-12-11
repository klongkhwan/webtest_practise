import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser, getUserProfile, readJsonBody, supabaseAdmin } from '@/lib/supabase/server';
import { createCourseSchema } from '@/lib/validation';

const COURSE_STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'];

function toInt(value: string | null, fallback: number, min: number, max: number) {
  const n = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

// GET /api/courses - List all published courses
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);

    const status = searchParams.get('status') || 'PUBLISHED';
    const limit = toInt(searchParams.get('limit'), 20, 1, 100);
    const offset = toInt(searchParams.get('offset'), 0, 0, 1_000_000);

    // Only verify role if non-published statuses are explicitly requested
    let effectiveStatus = 'PUBLISHED';
    if (status !== 'PUBLISHED') {
      const authUser = await getAuthUser(request);
      if (authUser) {
        const userProfile = await getUserProfile(authUser.id);
        if (userProfile?.role === 'INSTRUCTOR' || userProfile?.role === 'ADMIN') {
          effectiveStatus = status;
        }
      }
    }

    // Use admin client to bypass RLS for course listing
    const client = supabaseAdmin!;
    const statuses = effectiveStatus
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => COURSE_STATUSES.includes(s));
    if (statuses.length === 0) statuses.push('PUBLISHED');
    let query = client
      .from('courses')
      .select('*, instructor:users(id,email,full_name), lessons(count), enrollments(count)')
      .in('status', statuses)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    // Search filter
    // Escape LIKE wildcards so user input is matched literally
    const search = searchParams.get('search')?.trim().slice(0, 100);
    if (search) {
      const escaped = search.replace(/[\\%_]/g, (ch) => `\\${ch}`);
      query = query.ilike('title', `%${escaped}%`);
    }

    const { data: courses, error } = await query;
    
    if (error) {
      console.error('Fetch courses error:', error);
      return NextResponse.json(
        { error: 'Failed to fetch courses' },
        { status: 500 }
      );
    }

    // Map Supabase count format to flat fields
    const mapped = (courses || []).map(c => ({
      ...c,
      lessons_count: c.lessons?.[0]?.count ?? 0,
      enrollments_count: c.enrollments?.[0]?.count ?? 0,
      lessons: undefined,
      enrollments: undefined,
    }));
    
    return NextResponse.json({ courses: mapped });
  } catch (error) {
    console.error('Courses GET error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// POST /api/courses - Create a new course (Instructor/Admin only)
export async function POST(request: NextRequest) {
  try {
    // Check authentication
    const authUser = await getAuthUser(request);
    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    
    // Get user profile to check role
    const user = await getUserProfile(authUser.id);
    
    if (!user || (user.role !== 'INSTRUCTOR' && user.role !== 'ADMIN')) {
      return NextResponse.json(
        { error: 'Only instructors can create courses' },
        { status: 403 }
      );
    }
    
    // Validate input
    const body = await readJsonBody(request);
    const validation = createCourseSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'Invalid input', details: validation.error.flatten() },
        { status: 400 }
      );
    }
    
    // Prevent duplicate title
    const normalizedTitle = validation.data.title.trim();
    const { data: existingCourse, error: duplicateCheckError } = await supabaseAdmin!
      .from('courses')
      .select('id,title')
      .ilike('title', normalizedTitle)
      .maybeSingle();

    if (duplicateCheckError && duplicateCheckError.code !== 'PGRST116') {
      console.error('Duplicate title check error:', duplicateCheckError);
      return NextResponse.json(
        { error: 'Failed to validate course title' },
        { status: 500 }
      );
    }

    if (existingCourse) {
      return NextResponse.json(
        { error: 'Course title already exists' },
        { status: 409 }
      );
    }

    // Create course
    const { data: course, error } = await supabaseAdmin!
      .from('courses')
      .insert({
        ...validation.data,
        title: normalizedTitle,
        created_by: user.id,
        status: 'DRAFT',
      })
      .select('*, instructor:users(id,email,full_name)')
      .single();
    
    if (error) {
      console.error('Create course error:', error);
      return NextResponse.json(
        { error: 'Failed to create course' },
        { status: 500 }
      );
    }
    
    return NextResponse.json({ course }, { status: 201 });
  } catch (error) {
    console.error('Courses POST error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
