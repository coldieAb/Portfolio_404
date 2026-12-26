import { defineConfig, devices } from '@playwright/test';

// Tests run against the built site: npm run build, then npm run test:browser
const port = 4330;
const gpu = { channel: 'chrome', launchOptions: { args: ['--headless=new', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] } };

export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.ts',
  timeout: 45_000,
  workers: 2,
  reporter: [['list']],
  use: { baseURL: process.env.TEST_URL ?? `http://localhost:${port}/`, serviceWorkers: 'block' },
  webServer: process.env.TEST_URL ? undefined : { command: `npx astro preview --port ${port}`, port, reuseExistingServer: true },
  projects: [
    { name: 'desktop', use: { ...gpu, viewport: { width: 1440, height: 900 } }, testIgnore: /phone/ },
    { name: 'phone', use: { ...gpu, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }, testMatch: /phone/ },
    // npx playwright install firefox webkit, then npm run test:browser -- --project=firefox
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testMatch: /basics/ },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, testMatch: /basics/ },
    // Swipes are sent through Chrome's own tools, so an iPhone runs only the tests without them
    { name: 'iphone', use: { ...devices['iPhone 15'] }, testMatch: /phone/, grep: /next button|dial/ },
  ],
});
