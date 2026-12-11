import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser, getUserProfile, supabaseAdmin } from '@/lib/supabase/server';

// GET /api/progress/[courseId] - Get progress for a course
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ courseId: string }> }
) {
  try {
    const { courseId } = await params;

    // Check authentication
    const authUser = await getAuthUser(request);
    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    
    // Get user profile
    const user = await getUserProfile(authUser.id);
    
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }
    
    // Validate course exists and load enrollment in parallel
    const [courseRes, enrollmentRes] = await Promise.all([
      supabaseAdmin!
        .from('courses')
        .select('id')
        .eq('id', courseId)
        .maybeSingle(),
      supabaseAdmin!
        .from('enrollments')
        .select('*')
        .eq('user_id', user.id)
        .eq('course_id', courseId)
        .maybeSingle(),
    ]);
    const { data: course, error: courseError } = courseRes;

    if (courseError) {
      console.error('Course lookup error:', courseError);
      return NextResponse.json(
        { error: 'Failed to validate course' },
        { status: 500 }
      );
    }

    if (!course) {
      return NextResponse.json(
        { error: 'Course does not exist' },
        { status: 404 }
      );
    }

    const { data: enrollment, error: enrollmentError } = enrollmentRes;

    if (enrollmentError) {
      console.error('Enrollment lookup error:', enrollmentError);
      return NextResponse.json(
        { error: 'Failed to validate enrollment' },
        { status: 500 }
      );
    }

    if (!enrollment) {
      return NextResponse.json(
        {
          enrolled: false,
          message: 'You are not enrolled in this course yet',
        },
        { status: 200 }
      );
    }

    // Get lesson progress and total lesson count in parallel
    const [progressRes, countRes] = await Promise.all([
      supabaseAdmin!
        .from('lesson_progress')
        .select('*, lesson:lessons(id, title, order_index, is_free, duration_minutes)')
        .eq('user_id', user.id)
        .eq('course_id', courseId),
      supabaseAdmin!
        .from('lessons')
        .select('id', { count: 'exact', head: true })
        .eq('course_id', courseId),
    ]);
    const { data: lessonProgress, error } = progressRes;
    
    if (error) {
      console.error('Fetch progress error:', error);
      return NextResponse.json(
        { error: 'Failed to fetch progress' },
        { status: 500 }
      );
    }
    
    const totalLessons = countRes.count;
    
    return NextResponse.json({
      enrollment,
      lessonProgress: lessonProgress || [],
      totalLessons: totalLessons || 0,
      completedLessons: lessonProgress?.filter(p => p.is_completed).length || 0,
    });
  } catch (error) {
    console.error('Progress GET error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
