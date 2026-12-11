import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser, getUserProfile, readJsonBody, supabaseAdmin } from '@/lib/supabase/server';
import { markLessonCompleteSchema } from '@/lib/validation';

// POST /api/progress - Mark lesson as complete
export async function POST(request: NextRequest) {
  try {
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
    
    // Validate input
    const body = await readJsonBody(request);
    const validation = markLessonCompleteSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'Invalid input', details: validation.error.flatten() },
        { status: 400 }
      );
    }
    
    const { lesson_id, course_id } = validation.data;
    
    // Check enrollment
    const { data: enrollment } = await supabaseAdmin!
      .from('enrollments')
      .select('*')
      .eq('user_id', user.id)
      .eq('course_id', course_id)
      .in('status', ['ACTIVE', 'COMPLETED'])
      .maybeSingle();
    
    if (!enrollment) {
      return NextResponse.json(
        { error: 'Not enrolled in this course' },
        { status: 403 }
      );
    }
    
    // Check if the lesson has a quiz, and if so, check if they passed it
    const { data: lessonData } = await supabaseAdmin!
      .from('lessons')
      .select('id, course_id, quiz:quizzes(id, is_published)')
      .eq('id', lesson_id)
      .maybeSingle();

    // The lesson must exist and belong to the given course, otherwise progress could be
    // credited to the wrong course (the DB trigger counts progress rows by course_id)
    if (!lessonData || lessonData.course_id !== course_id) {
      return NextResponse.json({ error: 'Lesson not found in this course' }, { status: 404 });
    }

    // Only published quizzes gate completion: students cannot open unpublished ones
    const publishedQuizzes = ((lessonData.quiz as any[]) || []).filter((q) => q.is_published);
    if (publishedQuizzes.length > 0) {
      const quizObj = publishedQuizzes[0];
      const { data: passAttempt } = await supabaseAdmin!
        .from('quiz_attempts')
        .select('id')
        .eq('user_id', user.id)
        .eq('quiz_id', quizObj.id)
        .eq('is_passed', true)
        .limit(1);

      if (!passAttempt || passAttempt.length === 0) {
        return NextResponse.json(
          { error: 'You must pass the quiz before completing this lesson.' },
          { status: 400 }
        );
      }
    }

    // Upsert lesson progress
    const { data: progress, error } = await supabaseAdmin!
      .from('lesson_progress')
      .upsert({
        user_id: user.id,
        lesson_id,
        course_id,
        is_completed: true,
        completed_at: new Date().toISOString(),
        last_accessed_at: new Date().toISOString(),
      }, {
        onConflict: 'user_id,lesson_id',
      })
      .select()
      .single();
    
    if (error) {
      console.error('Update progress error:', error);
      return NextResponse.json(
        { error: 'Failed to update progress' },
        { status: 500 }
      );
    }
    
    // Get updated enrollment (progress recalculated by trigger)
    const { data: updatedEnrollment } = await supabaseAdmin!
      .from('enrollments')
      .select('*')
      .eq('id', enrollment.id)
      .single();

    // Auto-generate certificate if course completed
    let certificate = null;
    if (updatedEnrollment && updatedEnrollment.progress_percent >= 100) {
      // The DB trigger normally marks the enrollment COMPLETED; do it here if it did not
      if (updatedEnrollment.status !== 'COMPLETED') {
        await supabaseAdmin!
          .from('enrollments')
          .update({ status: 'COMPLETED', completed_at: new Date().toISOString() })
          .eq('id', enrollment.id);
        updatedEnrollment.status = 'COMPLETED';
      }

      // Check if certificate already exists
      const { data: existingCert } = await supabaseAdmin!
        .from('certificates')
        .select('id')
        .eq('user_id', user.id)
        .eq('course_id', course_id)
        .maybeSingle();

      if (existingCert) {
        certificate = existingCert;
      } else {
        const certNumber = `CERT-${Date.now()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
        const { data: newCert } = await supabaseAdmin!
          .from('certificates')
          .insert({
            user_id: user.id,
            course_id,
            enrollment_id: enrollment.id,
            certificate_number: certNumber,
            issued_at: new Date().toISOString(),
          })
          .select()
          .single();

        certificate = newCert;
      }
    }

    return NextResponse.json({
      message: 'Lesson marked as complete',
      progress,
      enrollment: updatedEnrollment,
      certificate,
    });
  } catch (error) {
    console.error('Progress POST error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
