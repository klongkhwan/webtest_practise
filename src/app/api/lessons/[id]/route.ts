import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser, getUserProfile, readJsonBody, supabaseAdmin } from '@/lib/supabase/server';
import { updateLessonSchema } from '@/lib/validation';

// GET /api/lessons/[id] - Get lesson details with progress
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    // Fetch lesson and auth user in parallel
    const [lessonResult, authUser] = await Promise.all([
      supabaseAdmin!
        .from('lessons')
        .select(`
          id,
          course_id,
          title,
          content,
          video_url,
          order_index,
          is_free,
          duration_minutes,
          created_at,
          updated_at,
          course:courses(
            id,
            title,
            is_paid,
            price,
            lessons(id,title,order_index,is_free,duration_minutes)
          ),
          quiz:quizzes(id, title, passing_score, is_published)
        `)
        .eq('id', id)
        .single(),
      getAuthUser(request)
    ]);

    const { data: lesson, error } = lessonResult;

    if (error || !lesson) {
      return NextResponse.json(
        { error: 'Lesson not found' },
        { status: 404 }
      );
    }

    // Lessons from a nested relation are unordered; sort so prev/next navigation is correct
    const courseRel = lesson.course as any;
    if (courseRel && Array.isArray(courseRel.lessons)) {
      courseRel.lessons.sort((a: any, b: any) => (a.order_index ?? 0) - (b.order_index ?? 0));
    }

    // Students can only take published quizzes, so expose only those
    // (an unpublished quiz would otherwise block lesson completion)
    const quizList = (Array.isArray(lesson.quiz) ? lesson.quiz : lesson.quiz ? [lesson.quiz] : [])
      .filter((q: any) => q.is_published);
    (lesson as any).quiz = quizList;

    let progress = null;
    let enrollment = null;
    let quizPassed = false;
    let lessonProgresses: any[] = [];
    let courseAccessible = false;

    if (authUser) {
      // Cached user profile
      const user = await getUserProfile(authUser.id);

      if (user) {
        // Reuse lessons already included in course relation
        const courseLessons = (lesson.course as any)?.lessons || [];
        const lessonIds = courseLessons.length > 0 
          ? courseLessons.map((l: any) => l.id) 
          : [id];

        const quizObj = quizList[0];

        // Fetch enrollment, all lesson progress, and quiz attempt in parallel
        const [enrollRes, progressRes, passAttemptRes] = await Promise.all([
          supabaseAdmin!
            .from('enrollments')
            .select('*')
            .eq('user_id', user.id)
            .eq('course_id', lesson.course_id)
            .maybeSingle(),
          supabaseAdmin!
            .from('lesson_progress')
            .select('*')
            .eq('user_id', user.id)
            .in('lesson_id', lessonIds),
          quizObj
            ? supabaseAdmin!
                .from('quiz_attempts')
                .select('id, is_passed')
                .eq('user_id', user.id)
                .eq('quiz_id', quizObj.id)
                .eq('is_passed', true)
                .limit(1)
            : Promise.resolve({ data: [] })
        ]);

        enrollment = enrollRes.data || null;
        lessonProgresses = progressRes.data || [];
        progress = lessonProgresses.find((p: any) => p.lesson_id === id) || null;

        if (passAttemptRes.data && passAttemptRes.data.length > 0) {
          quizPassed = true;
        }

        courseAccessible = enrollment?.status === 'ACTIVE' || enrollment?.status === 'COMPLETED';
      }
    }

    const hasAccess = lesson.is_free || courseAccessible;

    // Never send paid lesson content to users who have no access to it
    const lessonPayload = hasAccess
      ? lesson
      : { ...lesson, content: null, video_url: null };

    return NextResponse.json({
      lesson: lessonPayload,
      progress,
      enrollment,
      courseAccessible,
      hasAccess,
      quizPassed,
      lessonProgresses,
    });
  } catch (error) {
    console.error('Lesson GET error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// PATCH /api/lessons/[id] - Update lesson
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

    // Get lesson to check course ownership
    const { data: lesson } = await supabaseAdmin!
      .from('lessons')
      .select('course:courses!inner(created_by)')
      .eq('id', id)
      .single();

    if (!lesson) {
      return NextResponse.json({ error: 'Lesson not found' }, { status: 404 });
    }

    if ((lesson.course as any).created_by !== user.id && user.role !== 'ADMIN') {
      return NextResponse.json(
        { error: 'Not authorized to update this lesson' },
        { status: 403 }
      );
    }

    // Validate input
    const body = await readJsonBody(request);
    const validation = updateLessonSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'Invalid input', details: validation.error.flatten() },
        { status: 400 }
      );
    }

    // Prevent duplicate lesson title within the same course on update
    if (typeof validation.data.title === 'string') {
      const normalizedTitle = validation.data.title.trim();
      const { data: courseData } = await supabaseAdmin!
        .from('lessons')
        .select('course_id')
        .eq('id', id)
        .single();
        
      const courseId = courseData?.course_id;

      const { data: duplicateLesson, error: duplicateCheckError } = await supabaseAdmin!
        .from('lessons')
        .select('id,title')
        .eq('course_id', courseId)
        .ilike('title', normalizedTitle)
        .neq('id', id) // exclude current lesson
        .maybeSingle();

      if (duplicateCheckError && duplicateCheckError.code !== 'PGRST116') {
        console.error('Duplicate lesson title check error (PATCH):', duplicateCheckError);
        return NextResponse.json(
          { error: 'Failed to validate lesson title' },
          { status: 500 }
        );
      }

      if (duplicateLesson) {
        return NextResponse.json(
          { error: 'Lesson title already exists in this course' },
          { status: 409 }
        );
      }

      // Apply trimmed title to update
      (validation.data as any).title = normalizedTitle;
    }

    // Update lesson
    const { data: updatedLesson, error } = await supabaseAdmin!
      .from('lessons')
      .update(validation.data)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('Update lesson error:', error);
      return NextResponse.json(
        { error: 'Failed to update lesson' },
        { status: 500 }
      );
    }

    return NextResponse.json({ lesson: updatedLesson });
  } catch (error) {
    console.error('Lesson PATCH error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// DELETE /api/lessons/[id] - Delete lesson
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

    // Get lesson to check course ownership
    const { data: lesson } = await supabaseAdmin!
      .from('lessons')
      .select('course:courses!inner(created_by)')
      .eq('id', id)
      .single();

    if (!lesson) {
      return NextResponse.json({ error: 'Lesson not found' }, { status: 404 });
    }

    if ((lesson.course as any).created_by !== user.id && user.role !== 'ADMIN') {
      return NextResponse.json(
        { error: 'Not authorized to delete this lesson' },
        { status: 403 }
      );
    }

    // Delete quizzes linked to this lesson first
    const { error: deleteQuizzesError } = await supabaseAdmin!
      .from('quizzes')
      .delete()
      .eq('lesson_id', id);

    if (deleteQuizzesError) {
      console.error('Delete linked quizzes error:', deleteQuizzesError);
      return NextResponse.json(
        { error: 'Failed to delete lesson quizzes' },
        { status: 500 }
      );
    }

    // Delete lesson
    const { error } = await supabaseAdmin!
      .from('lessons')
      .delete()
      .eq('id', id);

    if (error) {
      console.error('Delete lesson error:', error);
      return NextResponse.json(
        { error: 'Failed to delete lesson' },
        { status: 500 }
      );
    }

    return NextResponse.json({ message: 'Lesson deleted successfully' });
  } catch (error) {
    console.error('Lesson DELETE error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
