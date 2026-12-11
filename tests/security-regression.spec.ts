import { expect, test } from '@playwright/test';

// Read-only regression checks for the security fixes from the system audit.
// None of these requests create or modify data.

const FAKE_UUID = '00000000-0000-4000-8000-000000000000';

test.describe('Security regressions', () => {
  test('forged session cookie is not trusted by API auth', async ({ request }) => {
    const forged = {
      access_token: 'forged-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: FAKE_UUID, email: 'attacker@example.com' },
    };
    const value = 'base64-' + Buffer.from(JSON.stringify(forged)).toString('base64');
    const res = await request.get('/api/auth/me', {
      headers: { Cookie: `sb-forged-auth-token=${value}` },
    });
    expect(res.status()).toBe(401);
  });

  test('register rejects an auth_id that does not exist', async ({ request }) => {
    const res = await request.post('/api/auth/register', {
      data: { auth_id: FAKE_UUID, email: 'nobody@example.com', full_name: 'Nobody', role: 'ADMIN' },
    });
    expect(res.status()).toBe(400);
  });

  test('register rejects malformed JSON with 400', async ({ request }) => {
    const res = await request.post('/api/auth/register', {
      headers: { 'Content-Type': 'application/json' },
      data: '{not json',
    });
    expect(res.status()).toBe(400);
  });

  test('question answer keys require authentication', async ({ request }) => {
    const res = await request.get(`/api/questions?quizId=${FAKE_UUID}`);
    expect(res.status()).toBe(401);
  });

  test('quiz mutation endpoints require authentication', async ({ request }) => {
    const patch = await request.patch(`/api/quizzes/${FAKE_UUID}`, { data: { is_published: true } });
    expect(patch.status()).toBe(401);
    const del = await request.delete(`/api/questions/${FAKE_UUID}`);
    expect(del.status()).toBe(401);
  });

  test('course list clamps limit and ignores invalid status', async ({ request }) => {
    const res = await request.get('/api/courses?limit=100000&status=BOGUS');
    expect(res.ok()).toBeTruthy();
    const body = await res.json();
    expect(body.courses.length).toBeLessThanOrEqual(100);
    for (const c of body.courses) expect(c.status).toBe('PUBLISHED');
  });

  test('course search treats wildcards literally', async ({ request }) => {
    const res = await request.get('/api/courses?search=%25%25%25_');
    expect(res.ok()).toBeTruthy();
  });

  test('public course/lesson/quiz data does not leak paid content or answers', async ({ request }) => {
    const list = await request.get('/api/courses?limit=10');
    const { courses } = await list.json();
    test.skip(!courses?.length, 'No published courses to inspect');

    for (const c of courses.slice(0, 5)) {
      const detail = await request.get(`/api/courses/${c.id}`);
      expect(detail.ok()).toBeTruthy();
      const { course } = await detail.json();
      const lessons = course.lessons || [];
      // Lessons come back in order
      const order = lessons.map((l: any) => l.order_index ?? 0);
      expect(order).toEqual([...order].sort((a: number, b: number) => a - b));
      for (const l of lessons) {
        if (!l.is_free) {
          expect(l.content ?? null).toBeNull();
          expect(l.video_url ?? null).toBeNull();
        }
      }

      const lessonList = await request.get(`/api/lessons?courseId=${c.id}`);
      for (const l of (await lessonList.json()).lessons || []) {
        if (!l.is_free) expect(l.content ?? null).toBeNull();
      }

      const quizzes = await request.get(`/api/quizzes?courseId=${c.id}`);
      for (const q of (await quizzes.json()).quizzes || []) {
        if (!q.is_published) continue;
        const quizRes = await request.get(`/api/quiz/${q.id}`);
        if (!quizRes.ok()) continue;
        const text = await quizRes.text();
        expect(text).not.toContain('is_correct');
        expect(text).not.toContain('"explanation"');
      }

      const firstPaid = lessons.find((l: any) => !l.is_free);
      if (firstPaid) {
        const lessonRes = await request.get(`/api/lessons/${firstPaid.id}`);
        const body = await lessonRes.json();
        expect(body.hasAccess).toBe(false);
        expect(body.lesson.content ?? null).toBeNull();
        expect(body.lesson.video_url ?? null).toBeNull();
      }
    }
  });
});
