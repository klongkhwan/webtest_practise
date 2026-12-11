import { NextRequest, NextResponse } from 'next/server';
import { canManageQuestion, canManageQuiz, getAuthUser, getUserProfile, readJsonBody, supabaseAdmin } from '@/lib/supabase/server';
import { createQuestionSchema } from '@/lib/validation';

// GET /api/questions?quizId= - Get questions for a quiz
export async function GET(request: NextRequest) {
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const quizId = searchParams.get('quizId');

    // This endpoint returns answer keys (is_correct), so only the quiz's course owner/admin may read it
    const currentUser = await getUserProfile(authUser.id);
    if (quizId && !(await canManageQuiz(currentUser, quizId))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (quizId) {
      // Get quiz with questions and choices
      const { data: quiz, error: quizError } = await supabaseAdmin!
        .from('quizzes')
        .select('*, course:courses(id, title)')
        .eq('id', quizId)
        .single();

      if (quizError || !quiz) {
        return NextResponse.json({ error: 'Quiz not found' }, { status: 404 });
      }

      const { data: questions, error: qError } = await supabaseAdmin!
        .from('questions')
        .select('*, choices(*)')
        .eq('quiz_id', quizId)
        .order('order_index')
        .order('order_index', { referencedTable: 'choices' });

      if (qError) {
        return NextResponse.json({ error: 'Failed to fetch questions' }, { status: 500 });
      }

      return NextResponse.json({ quiz, questions: questions || [] });
    }

    return NextResponse.json({ error: 'quizId is required' }, { status: 400 });
  } catch (error) {
    console.error('Questions GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// POST /api/questions - Create a question (or choices)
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
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    // Check if creating choices (has question_id + choices array)
    if (body.question_id && body.choices) {
      const { question_id, choices } = body;

      const validChoices = Array.isArray(choices) && choices.length > 0 && choices.every(
        (c: any) => c && typeof c.text === 'string' && c.text.trim() && c.text.length <= 500 && typeof c.is_correct === 'boolean'
      );
      if (!validChoices) {
        return NextResponse.json({ error: 'Invalid choices' }, { status: 400 });
      }

      if (!(await canManageQuestion(currentUser, question_id))) {
        return NextResponse.json({ error: 'Question not found or not authorized' }, { status: 403 });
      }

      const { data: newChoices, error } = await supabaseAdmin!
        .from('choices')
        .insert(choices.map((c: { text: string; is_correct: boolean; order_index: number }, i: number) => ({
          question_id,
          text: c.text.trim(),
          is_correct: c.is_correct,
          order_index: typeof c.order_index === 'number' ? c.order_index : i,
        })))
        .select();

      if (error) {
        console.error('Create choices error:', error);
        return NextResponse.json({ error: 'Failed to create choices' }, { status: 500 });
      }

      return NextResponse.json({ choices: newChoices }, { status: 201 });
    }

    // Creating a question
    const validation = createQuestionSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'Invalid input', details: validation.error.flatten() },
        { status: 400 }
      );
    }

    const { quiz_id, question, explanation, points } = validation.data;

    if (!(await canManageQuiz(currentUser, quiz_id))) {
      return NextResponse.json({ error: 'Quiz not found or not authorized' }, { status: 403 });
    }

    // Get next order index
    const { count } = await supabaseAdmin!
      .from('questions')
      .select('*', { count: 'exact', head: true })
      .eq('quiz_id', quiz_id);

    const { data: newQuestion, error } = await supabaseAdmin!
      .from('questions')
      .insert({
        quiz_id,
        question,
        explanation,
        points,
        order_index: (count || 0) + 1,
      })
      .select()
      .single();

    if (error) {
      console.error('Create question error:', error);
      return NextResponse.json({ error: 'Failed to create question' }, { status: 500 });
    }

    return NextResponse.json({ question: newQuestion }, { status: 201 });
  } catch (error) {
    console.error('Questions POST error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
