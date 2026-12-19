import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['test/unit/**/*.test.ts'], environment: 'node' } },
      {
        plugins: [
          cloudflareTest({
            config: './cloudflare.config.ts',
            remoteBindings: false,
            // The fake clock and the Whisper stand-in exist only here, never in production.
            miniflare: { bindings: { TEST_CLOCK: '1', FAKE_AI: '1' } },
          }),
        ],
        test: { name: 'worker', include: ['test/worker/**/*.test.ts'] },
      },
    ],
  },
});
