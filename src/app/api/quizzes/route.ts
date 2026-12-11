import { NextRequest, NextResponse } from 'next/server';
import { canManageCourse, getAuthUser, getUserProfile, readJsonBody, supabaseAdmin } from '@/lib/supabase/server';
import { createQuizSchema } from '@/lib/validation';

// GET /api/quizzes?courseId=xxx - List quizzes for a course
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const courseId = searchParams.get('courseId');

    if (!courseId) {
      return NextResponse.json({ error: 'courseId is required' }, { status: 400 });
    }

    const { data: quizzes, error } = await supabaseAdmin!
      .from('quizzes')
      .select('*, questions(count), lesson:lessons(id, title)')
      .eq('course_id', courseId)
      .order('created_at', { ascending: true });

    if (error) {
      console.error('Fetch quizzes error:', error);
      return NextResponse.json({ error: 'Failed to fetch quizzes' }, { status: 500 });
    }

    const mapped = (quizzes || []).map(q => ({
      ...q,
      questions_count: q.questions?.[0]?.count ?? 0,
      questions: undefined,
    }));

    return NextResponse.json({ quizzes: mapped });
  } catch (error) {
    console.error('Quizzes GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// POST /api/quizzes - Create a quiz
export async function POST(request: NextRequest) {
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const currentUser = await getUserProfile(authUser.id);

    if (!currentUser || (currentUser.role !== 'INSTRUCTOR' && currentUser.role !== 'ADMIN')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body = await readJsonBody(request);
    const validation = createQuizSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'Invalid input', details: validation.error.flatten() },
        { status: 400 }
      );
    }

    if (!(await canManageCourse(currentUser, validation.data.course_id))) {
      return NextResponse.json({ error: 'Course not found or not authorized' }, { status: 403 });
    }

    // A lesson-linked quiz must belong to the same course
    if (validation.data.lesson_id) {
      const { data: lesson } = await supabaseAdmin!
        .from('lessons')
        .select('course_id')
        .eq('id', validation.data.lesson_id)
        .maybeSingle();
      if (!lesson || lesson.course_id !== validation.data.course_id) {
        return NextResponse.json({ error: 'Lesson does not belong to this course' }, { status: 400 });
      }
    }

    const { data: quiz, error } = await supabaseAdmin!
      .from('quizzes')
      .insert({
        ...validation.data,
        is_published: false,
      })
      .select()
      .single();

    if (error) {
      console.error('Create quiz error:', error);
      return NextResponse.json({ error: 'Failed to create quiz' }, { status: 500 });
    }

    return NextResponse.json({ quiz }, { status: 201 });
  } catch (error) {
    console.error('Quizzes POST error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
