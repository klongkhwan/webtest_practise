import { test, expect } from '@playwright/test';

test.describe('Performance Benchmark', () => {
  test('measure navigation and API response times', async ({ page }) => {
    test.setTimeout(90000);

    console.log('\n=== MEASURING BASELINE PERFORMANCE ===\n');

    // 1. Initial Load of Home Page
    console.log('--- 1. Home Page Initial Load ---');
    const homeStart = Date.now();
    await page.goto('http://localhost:3000', { waitUntil: 'load' });
    const homeLoadTime = Date.now() - homeStart;

    const homeMetrics = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
      const paint = performance.getEntriesByType('paint');
      const fcp = paint.find(p => p.name === 'first-contentful-paint')?.startTime || 0;
      return {
        ttfb: Math.round(nav.responseStart - nav.requestStart),
        domContentLoaded: Math.round(nav.domContentLoadedEventEnd - nav.startTime),
        load: Math.round(nav.loadEventEnd - nav.startTime),
        fcp: Math.round(fcp),
      };
    });
    console.log(`Home Page - Total Load: ${homeLoadTime}ms, TTFB: ${homeMetrics.ttfb}ms, FCP: ${homeMetrics.fcp}ms, DCL: ${homeMetrics.domContentLoaded}ms, Load: ${homeMetrics.load}ms\n`);

    // 2. Login Page & Authentication
    console.log('--- 2. Login & Navigation to Dashboard ---');
    await page.goto('http://localhost:3000/login', { waitUntil: 'load' });
    await page.getByRole('textbox', { name: 'Email *' }).fill('adminpreaw@gmail.com');
    await page.getByLabel('Password *').fill('test1150');

    const loginClickStart = Date.now();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/dashboard', { timeout: 15000 });
    const loginToDashboardUrlTime = Date.now() - loginClickStart;

    // Wait until dashboard content is visible and loader is gone
    await page.waitForSelector('h1:has-text("ADMIN PREAW"), section', { timeout: 15000 });
    await page.waitForFunction(() => {
      const loader = document.querySelector('.loader');
      const mainContent = document.querySelector('main > div');
      const isLoaderHidden = !loader || !document.querySelector('.fixed .loader');
      const isContentVisible = mainContent && getComputedStyle(mainContent).visibility === 'visible';
      return isLoaderHidden && isContentVisible;
    }, { timeout: 15000 });
    const dashboardFullVisibleTime = Date.now() - loginClickStart;

    console.log(`Login submit to URL change: ${loginToDashboardUrlTime}ms`);
    console.log(`Login submit to Dashboard fully rendered: ${dashboardFullVisibleTime}ms\n`);

    // 3. Navigation between menus (client-side soft navigation)
    console.log('--- 3. Client-side Navigation: Dashboard -> Courses ---');
    const navCoursesStart = Date.now();
    const coursesLink = page.locator('aside nav a[href="/courses"]');
    await coursesLink.click();

    await page.waitForURL('**/courses');
    const urlChangeTime = Date.now() - navCoursesStart;

    await page.waitForFunction(() => {
      const loader = document.querySelector('.loader');
      const mainContent = document.querySelector('main > div');
      const isLoaderHidden = !loader || !document.querySelector('.fixed .loader');
      const isContentVisible = mainContent && getComputedStyle(mainContent).visibility === 'visible';
      return isLoaderHidden && isContentVisible;
    }, { timeout: 15000 });
    const coursesVisibleTime = Date.now() - navCoursesStart;
    console.log(`Dashboard -> Courses link click to URL change: ${urlChangeTime}ms`);
    console.log(`Dashboard -> Courses link click to Content VISIBLE (loader gone): ${coursesVisibleTime}ms\n`);

    // 4. Client-side Navigation: Courses -> Dashboard
    console.log('--- 4. Client-side Navigation: Courses -> Dashboard ---');
    const navDashStart = Date.now();
    const dashLink = page.locator('aside nav a[href="/dashboard"]');
    await dashLink.click();
    await page.waitForURL('**/dashboard');
    await page.waitForFunction(() => {
      const isLoaderHidden = !document.querySelector('.fixed .loader');
      const mainContent = document.querySelector('main > div');
      const isContentVisible = mainContent && getComputedStyle(mainContent).visibility === 'visible';
      return isLoaderHidden && isContentVisible;
    }, { timeout: 15000 });
    const dashReturnTime = Date.now() - navDashStart;
    console.log(`Courses -> Dashboard link click to Content VISIBLE: ${dashReturnTime}ms\n`);

    // 5. Client-side Navigation: Dashboard -> Profile
    console.log('--- 5. Client-side Navigation: Dashboard -> Profile ---');
    const navProfStart = Date.now();
    const profLink = page.locator('aside nav a[href="/profile"]');
    await profLink.click();
    await page.waitForURL('**/profile');
    await page.waitForFunction(() => {
      const isLoaderHidden = !document.querySelector('.fixed .loader');
      const mainContent = document.querySelector('main > div');
      const isContentVisible = mainContent && getComputedStyle(mainContent).visibility === 'visible';
      return isLoaderHidden && isContentVisible;
    }, { timeout: 15000 });
    const profVisibleTime = Date.now() - navProfStart;
    console.log(`Dashboard -> Profile link click to Content VISIBLE: ${profVisibleTime}ms\n`);

    // 5b. Warm Cache Navigation: Profile -> Courses & Courses -> Dashboard
    console.log('--- 5b. Warm Navigation: Profile -> Courses (Cached) ---');
    const warmCoursesStart = Date.now();
    await coursesLink.click();
    await page.waitForURL('**/courses');
    await page.waitForFunction(() => {
      const isLoaderHidden = !document.querySelector('.fixed .loader');
      const mainContent = document.querySelector('main > div');
      const isContentVisible = mainContent && getComputedStyle(mainContent).visibility === 'visible';
      return isLoaderHidden && isContentVisible;
    }, { timeout: 15000 });
    const warmCoursesTime = Date.now() - warmCoursesStart;
    console.log(`Warm Navigation (Profile -> Courses): ${warmCoursesTime}ms\n`);

    console.log('--- 5c. Warm Navigation: Courses -> Dashboard (Cached) ---');
    const warmDashStart = Date.now();
    await dashLink.click();
    await page.waitForURL('**/dashboard');
    await page.waitForFunction(() => {
      const isLoaderHidden = !document.querySelector('.fixed .loader');
      const mainContent = document.querySelector('main > div');
      const isContentVisible = mainContent && getComputedStyle(mainContent).visibility === 'visible';
      return isLoaderHidden && isContentVisible;
    }, { timeout: 15000 });
    const warmDashTime = Date.now() - warmDashStart;
    console.log(`Warm Navigation (Courses -> Dashboard): ${warmDashTime}ms\n`);

    // 6. Navigation to Course Detail Page
    console.log('--- 6. Navigation: Courses -> Course Detail ---');
    await page.goto('http://localhost:3000/courses', { waitUntil: 'load' });
    await page.waitForSelector('a[href^="/courses/"]', { timeout: 15000 });
    const firstCourseCard = page.locator('a[href^="/courses/"]').first();
    const courseHref = await firstCourseCard.getAttribute('href');

    const courseDetailStart = Date.now();
    await firstCourseCard.click();
    await page.waitForURL(`**${courseHref}`);
    await page.waitForFunction(() => {
      const isLoaderHidden = !document.querySelector('.fixed .loader');
      const mainContent = document.querySelector('main > div');
      const isContentVisible = mainContent && getComputedStyle(mainContent).visibility === 'visible';
      return isLoaderHidden && isContentVisible;
    }, { timeout: 15000 });
    const courseDetailVisibleTime = Date.now() - courseDetailStart;
    console.log(`Course card click to Course Detail VISIBLE: ${courseDetailVisibleTime}ms\n`);

    // 7. Measure API Endpoints with authenticated session
    console.log('--- 7. API Response Times (with auth cookies) ---');
    const endpoints = [
      '/api/auth/me',
      '/api/courses',
      '/api/enrollments',
      '/api/certificates',
      '/api/users',
    ];

    for (const ep of endpoints) {
      const times: number[] = [];
      for (let i = 0; i < 3; i++) {
        const epStart = Date.now();
        await page.request.get(`http://localhost:3000${ep}`);
        times.push(Date.now() - epStart);
      }
      const avg = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
      console.log(`${ep}: ${avg}ms (runs: ${times.join(', ')}ms)`);
    }

    console.log('\n=== MEASUREMENT COMPLETE ===\n');
  });
});
