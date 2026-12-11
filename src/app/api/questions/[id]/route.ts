import { NextRequest, NextResponse } from 'next/server';
import { canManageQuestion, getAuthUser, getUserProfile, readJsonBody, supabaseAdmin } from '@/lib/supabase/server';

// PATCH /api/questions/[id] - Update question and choices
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

    if (!(await canManageQuestion(currentUser, id))) {
      return NextResponse.json({ error: 'Question not found or not authorized' }, { status: 403 });
    }

    const body = await readJsonBody(request);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    const { question, explanation, points, choices } = body;

    if (question !== undefined && (typeof question !== 'string' || question.trim().length < 1 || question.length > 1000)) {
      return NextResponse.json({ error: 'Invalid question text' }, { status: 400 });
    }
    if (points !== undefined && (typeof points !== 'number' || points < 1 || points > 100)) {
      return NextResponse.json({ error: 'points must be between 1 and 100' }, { status: 400 });
    }
    if (choices !== undefined) {
      const validChoices = Array.isArray(choices) && choices.every(
        (c: any) => c && typeof c.text === 'string' && c.text.length <= 500 && typeof c.is_correct === 'boolean'
      );
      if (!validChoices) {
        return NextResponse.json({ error: 'Invalid choices' }, { status: 400 });
      }
      const nonEmpty = choices.filter((c: { text: string }) => c.text.trim());
      if (nonEmpty.length < 2 || !nonEmpty.some((c: { is_correct: boolean }) => c.is_correct)) {
        return NextResponse.json({ error: 'Provide at least 2 choices with one correct answer' }, { status: 400 });
      }
    }

    // Update question
    const updateData: Record<string, unknown> = {};
    if (question !== undefined) updateData.question = question;
    if (explanation !== undefined) updateData.explanation = explanation || null;
    if (points !== undefined) updateData.points = points;

    if (Object.keys(updateData).length > 0) {
      const { error: qError } = await supabaseAdmin!
        .from('questions')
        .update(updateData)
        .eq('id', id);

      if (qError) {
        console.error('Update question error:', qError);
        return NextResponse.json({ error: 'Failed to update question' }, { status: 500 });
      }
    }

    // Update choices if provided
    if (choices && Array.isArray(choices)) {
      // Delete existing choices (validated above, so the replacement set is never empty)
      const { error: deleteError } = await supabaseAdmin!
        .from('choices')
        .delete()
        .eq('question_id', id);

      if (deleteError) {
        console.error('Delete old choices error:', deleteError);
        return NextResponse.json({ error: 'Failed to update choices' }, { status: 500 });
      }

      // Insert new choices
      const choicesPayload = choices
        .filter((c: { text: string }) => c.text?.trim())
        .map((c: { text: string; is_correct: boolean }, i: number) => ({
          question_id: id,
          text: c.text.trim(),
          is_correct: c.is_correct,
          order_index: i,
        }));

      if (choicesPayload.length > 0) {
        const { error: cError } = await supabaseAdmin!
          .from('choices')
          .insert(choicesPayload);

        if (cError) {
          console.error('Update choices error:', cError);
          return NextResponse.json({ error: 'Failed to update choices' }, { status: 500 });
        }
      }
    }

    return NextResponse.json({ message: 'Question updated' });
  } catch (error) {
    console.error('Question PATCH error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// DELETE /api/questions/[id]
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

    if (!currentUser || (currentUser.role !== 'INSTRUCTOR' && currentUser.role !== 'ADMIN')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (!(await canManageQuestion(currentUser, id))) {
      return NextResponse.json({ error: 'Question not found or not authorized' }, { status: 403 });
    }

    const { error } = await supabaseAdmin!
      .from('questions')
      .delete()
      .eq('id', id);

    if (error) {
      return NextResponse.json({ error: 'Failed to delete question' }, { status: 500 });
    }

    return NextResponse.json({ message: 'Question deleted' });
  } catch (error) {
    console.error('Question DELETE error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
