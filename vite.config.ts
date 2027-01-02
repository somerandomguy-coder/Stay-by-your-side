import { cloudflare } from '@cloudflare/vite-plugin';
import react from '@vitejs/plugin-react';
import { bindings } from 'cf/config';
import { defineConfig } from 'vite';
import { downloads } from './tools/zip-plugin.ts';

// Workers AI only runs remotely, which needs a Cloudflare login. In local dev a stand-in replaces
// Whisper unless you run with CF_REMOTE=1. Builds for production are never changed.
const remote = process.env.CF_REMOTE === '1';

export default defineConfig(({ command }) => ({
  plugins: [
    downloads(),
    react(),
    cloudflare({
      remoteBindings: remote,
      config: (c) => (command === 'serve' && !remote
        ? { ...c, worker: { ...c.worker, env: { ...c.worker.env, FAKE_AI: bindings.text('1') } } }
        : c),
    }),
  ],
  worker: { format: 'es' },
}));
