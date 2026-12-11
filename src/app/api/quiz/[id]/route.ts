import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser, supabaseAdmin } from '@/lib/supabase/server';

// GET /api/quiz/[id] - Get quiz with questions
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    // Get quiz with questions and choices
    const { data: quiz, error } = await supabaseAdmin!
      .from('quizzes')
      .select(`
        *,
        course:courses(id, title),
        lesson:lessons(id, title, course_id, course:courses(id, title)),
        questions:questions(
          *,
          choices:choices(*)
        )
      `)
      .eq('id', id)
      .eq('is_published', true)
      .single();

    if (error || !quiz) {
      return NextResponse.json(
        { error: 'Quiz not found' },
        { status: 404 }
      );
    }

    // Strip answer keys and explanations: grading happens server-side in /api/quiz/submit
    const questions = (quiz.questions || [])
      .slice()
      .sort((a: any, b: any) => (a.order_index ?? 0) - (b.order_index ?? 0))
      .map((q: any) => {
        const { explanation: _explanation, ...question } = q;
        return {
          ...question,
          choices: (q.choices || [])
            .slice()
            .sort((a: any, b: any) => (a.order_index ?? 0) - (b.order_index ?? 0))
            .map(({ is_correct: _isCorrect, ...choice }: any) => choice),
        };
      });

    return NextResponse.json({
      quiz: { ...quiz, questions },
    });
  } catch (error) {
    console.error('Quiz GET error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
