import { expect, test } from '@playwright/test';

// Read-only: logs in and opens the main pages, failing on uncaught runtime errors.
const email = process.env.SMOKE_EMAIL ?? 'adminpreaw@gmail.com';
const password = process.env.SMOKE_PASSWORD ?? 'test1150';

test('main pages render without runtime errors', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`${page.url()}: ${err.message}`));

  await page.goto('/login');
  await page.getByRole('textbox', { name: 'Email *' }).fill(email);
  await page.getByLabel('Password *').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/dashboard/, { timeout: 20_000 });

  const me = await page.request.get('/api/auth/me');
  expect(me.ok()).toBeTruthy();

  const paths = ['/dashboard', '/courses', '/profile', '/instructor', '/admin'];
  const { courses } = await (await page.request.get('/api/courses?limit=3')).json();
  for (const c of courses || []) {
    paths.push(`/courses/${c.id}`);
    const { course } = await (await page.request.get(`/api/courses/${c.id}`)).json();
    if (course?.lessons?.[0]) paths.push(`/lessons/${course.lessons[0].id}`);
    const { quizzes } = await (await page.request.get(`/api/quizzes?courseId=${c.id}`)).json();
    const published = (quizzes || []).find((q: any) => q.is_published);
    if (published) paths.push(`/quiz/${published.id}`);
  }

  for (const path of paths) {
    const res = await page.goto(path, { waitUntil: 'networkidle' });
    expect(res?.status(), path).toBeLessThan(400);
    await expect(page.locator('body')).not.toContainText('Application error');
  }

  expect(errors).toEqual([]);
});
