import { defineConfig } from '@playwright/test';

// Rooms start a new day at 4am, so a test running past it would see "yesterday". Pretend to be wherever
// it is about noon now. (Etc/GMT names have their sign reversed: Etc/GMT-7 is 7 hours ahead.)
const ahead = 12 - new Date().getUTCHours();
const timezoneId = `Etc/GMT${ahead > 0 ? '-' : '+'}${Math.abs(ahead)}`;

export default defineConfig({
  testDir: 'e2e',
  timeout: 6 * 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  use: {
    timezoneId,
    baseURL: 'http://localhost:5199',
    channel: process.env.CI ? undefined : 'chrome',
    permissions: ['camera', 'microphone'],
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  },
  webServer: {
    // REAL_SFU=1 tests live video through Cloudflare itself, with the keys from npm run setup:live.
    command: `npx vite --port 5199 --strictPort${process.env.REAL_SFU ? ' --mode live' : ''}`,
    url: 'http://localhost:5199',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
