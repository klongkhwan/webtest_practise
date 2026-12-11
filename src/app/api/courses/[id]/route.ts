import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser, getUserProfile, readJsonBody, supabaseAdmin } from '@/lib/supabase/server';
import { updateCourseSchema } from '@/lib/validation';

// GET /api/courses/[id] - Get course details with lessons
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    // Fetch course and auth user in parallel
    const [courseResult, authUser] = await Promise.all([
      supabaseAdmin!
        .from('courses')
        .select(`
          *,
          instructor:users(id,email,full_name),
          lessons(*, quiz:quizzes(*, questions(count))),
          enrollments(count)
        `)
        .eq('id', id)
        .single(),
      getAuthUser(request)
    ]);

    const { data: course, error } = courseResult;

    if (error || !course) {
      return NextResponse.json(
        { error: 'Course not found' },
        { status: 404 }
      );
    }

    let enrollment = null;
    let lessonProgresses: any[] = [];
    let canManage = false;

    if (Array.isArray(course.lessons)) {
      course.lessons.sort((a: any, b: any) => (a.order_index ?? 0) - (b.order_index ?? 0));
    }

    if (authUser) {
      const user = await getUserProfile(authUser.id);

      if (user) {
        canManage = user.role === 'ADMIN' || course.created_by === user.id;
        const lessonIds = (course.lessons && course.lessons.length > 0)
          ? course.lessons.map((l: any) => l.id)
          : [];

        // Fetch enrollment and lesson progress in parallel
        const [enrollRes, progressRes] = await Promise.all([
          supabaseAdmin!
            .from('enrollments')
            .select('*')
            .eq('user_id', user.id)
            .eq('course_id', id)
            .maybeSingle(),
          lessonIds.length > 0
            ? supabaseAdmin!
                .from('lesson_progress')
                .select('*')
                .eq('user_id', user.id)
                .in('lesson_id', lessonIds)
            : Promise.resolve({ data: [] })
        ]);

        enrollment = enrollRes.data || null;
        if (progressRes.data) {
          lessonProgresses = progressRes.data;
        }
      }
    }

    // Non-published courses are only visible to their owner/admin or already-enrolled students
    if (course.status !== 'PUBLISHED' && !canManage && !enrollment) {
      return NextResponse.json({ error: 'Course not found' }, { status: 404 });
    }

    const hasAccess = enrollment?.status === 'ACTIVE' || enrollment?.status === 'COMPLETED';

    // The overview only needs lesson metadata; don't leak paid lesson bodies
    // or quiz answer data to users without access.
    if (!canManage && Array.isArray(course.lessons)) {
      course.lessons = course.lessons.map((l: any) => ({
        ...l,
        content: hasAccess || l.is_free ? l.content : null,
        video_url: hasAccess || l.is_free ? l.video_url : null,
      }));
    }

    return NextResponse.json({
      course,
      enrollment,
      hasAccess,
      lessonProgresses,
    });
  } catch (error) {
    console.error('Course GET error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// PATCH /api/courses/[id] - Update course
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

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

    // Check ownership or admin
    const { data: course } = await supabaseAdmin!
      .from('courses')
      .select('created_by')
      .eq('id', id)
      .single();

    if (!course) {
      return NextResponse.json({ error: 'Course not found' }, { status: 404 });
    }

    if (course.created_by !== user.id && user.role !== 'ADMIN') {
      return NextResponse.json(
        { error: 'Not authorized to update this course' },
        { status: 403 }
      );
    }
    
    // Validate input
    const body = await readJsonBody(request);
    const validation = updateCourseSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'Invalid input', details: validation.error.flatten() },
        { status: 400 }
      );
    }
    
    const payload: Record<string, any> = { ...validation.data };

    // Prevent duplicate title when title is being updated
    if (typeof payload.title === 'string') {
      const normalizedTitle = payload.title.trim();

      const { data: duplicateCourse, error: duplicateCheckError } = await supabaseAdmin!
        .from('courses')
        .select('id,title')
        .ilike('title', normalizedTitle)
        .neq('id', id)
        .maybeSingle();

      if (duplicateCheckError && duplicateCheckError.code !== 'PGRST116') {
        console.error('Duplicate title check error (PATCH):', duplicateCheckError);
        return NextResponse.json(
          { error: 'Failed to validate course title' },
          { status: 500 }
        );
      }

      if (duplicateCourse) {
        return NextResponse.json(
          { error: 'Course title already exists' },
          { status: 409 }
        );
      }

      payload.title = normalizedTitle;
    }

    // Update course
    const { data: updatedCourse, error } = await supabaseAdmin!
      .from('courses')
      .update(payload)
      .eq('id', id)
      .select('*, instructor:users(id,email,full_name)')
      .single();
    
    if (error) {
      console.error('Update course error:', error);
      return NextResponse.json(
        { error: 'Failed to update course' },
        { status: 500 }
      );
    }
    
    return NextResponse.json({ course: updatedCourse });
  } catch (error) {
    console.error('Course PATCH error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// DELETE /api/courses/[id] - Delete course
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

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

    // Check ownership or admin
    const { data: course } = await supabaseAdmin!
      .from('courses')
      .select('created_by')
      .eq('id', id)
      .single();

    if (!course) {
      return NextResponse.json({ error: 'Course not found' }, { status: 404 });
    }

    if (course.created_by !== user.id && user.role !== 'ADMIN') {
      return NextResponse.json(
        { error: 'Not authorized to delete this course' },
        { status: 403 }
      );
    }
    
    // Prevent deleting course when there are enrolled students
    const { count: enrolledCount, error: enrollmentCountError } = await supabaseAdmin!
      .from('enrollments')
      .select('id', { count: 'exact', head: true })
      .eq('course_id', id);

    if (enrollmentCountError) {
      console.error('Check enrollments before delete error:', enrollmentCountError);
      return NextResponse.json(
        { error: 'Failed to validate course enrollments' },
        { status: 500 }
      );
    }

    if ((enrolledCount ?? 0) > 0) {
      return NextResponse.json(
        { error: 'Cannot delete course with enrolled students' },
        { status: 409 }
      );
    }

    // No enrollments: delete lessons first, then course
    const { error: deleteLessonsError } = await supabaseAdmin!
      .from('lessons')
      .delete()
      .eq('course_id', id);

    if (deleteLessonsError) {
      console.error('Delete lessons error:', deleteLessonsError);
      return NextResponse.json(
        { error: 'Failed to delete course lessons' },
        { status: 500 }
      );
    }

    const { error } = await supabaseAdmin!
      .from('courses')
      .delete()
      .eq('id', id);

    if (error) {
      console.error('Delete course error:', error);
      return NextResponse.json(
        { error: 'Failed to delete course' },
        { status: 500 }
      );
    }

    return NextResponse.json({ message: 'Course deleted successfully' });
  } catch (error) {
    console.error('Course DELETE error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
