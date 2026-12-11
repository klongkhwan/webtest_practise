import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { canManageQuiz, getAuthUser, getUserProfile, readJsonBody, supabaseAdmin } from '@/lib/supabase/server';

// Only these fields may be changed through the API (prevents mass assignment of course_id, ids, etc.)
const updateQuizSchema = z.object({
  title: z.string().trim().min(3).max(255).optional(),
  description: z.string().max(2000).optional().nullable(),
  passing_score: z.number().min(0).max(100).optional(),
  time_limit_minutes: z.number().min(1).max(180).optional().nullable(),
  max_attempts: z.number().min(1).max(10).optional().nullable(),
  is_published: z.boolean().optional(),
  lesson_id: z.string().uuid().optional().nullable(),
});

// PATCH /api/quizzes/[id] - Update a quiz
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

    if (!currentUser || (currentUser.role !== 'INSTRUCTOR' && currentUser.role !== 'ADMIN')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (!(await canManageQuiz(currentUser, id))) {
      return NextResponse.json({ error: 'Quiz not found or not authorized' }, { status: 403 });
    }

    const body = await readJsonBody(request);
    const validation = updateQuizSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'Invalid input', details: validation.error.flatten() },
        { status: 400 }
      );
    }

    if (Object.keys(validation.data).length === 0) {
      return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 });
    }

    const { data: quiz, error } = await supabaseAdmin!
      .from('quizzes')
      .update(validation.data)
      .eq('id', id)
      .select()
      .maybeSingle();

    if (error) {
      console.error('Update quiz error:', error);
      return NextResponse.json({ error: 'Failed to update quiz' }, { status: 500 });
    }

    if (!quiz) {
      return NextResponse.json({ error: 'Quiz not found' }, { status: 404 });
    }

    return NextResponse.json({ quiz });
  } catch (error) {
    console.error('Quiz PATCH error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
