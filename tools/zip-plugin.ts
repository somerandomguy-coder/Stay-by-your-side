// Packs the browser extension and the Windows helper for download, so the site always offers the same
// version it was built with. In development they're packed on request.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync, type Zippable } from 'fflate';
import type { Plugin } from 'vite';

export const DOWNLOADS = { 'stay-extension.zip': 'extension', 'stay-helper-windows.zip': 'helper' };

export function pack(folder: string): Uint8Array {
  const files: Zippable = {};
  for (const e of readdirSync(folder, { withFileTypes: true, recursive: true })) {
    if (!e.isFile()) continue;
    const path = join(e.parentPath, e.name);
    // A fixed date: the same files always give the same zip.
    files[path.slice(folder.length + 1).replaceAll('\\', '/')] = [readFileSync(path), { mtime: '2027-01-01' }];
  }
  return zipSync(files, { level: 9 });
}

export function downloads(root = process.cwd()): Plugin {
  return {
    name: 'downloads',
    applyToEnvironment: (env) => env.name === 'client',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const folder = Object.entries(DOWNLOADS).find(([name]) => req.url?.split('?')[0] === `/${name}`)?.[1];
        if (!folder) return next();
        res.setHeader('Content-Type', 'application/zip');
        res.end(pack(join(root, folder)));
      });
    },
    generateBundle() {
      for (const [fileName, folder] of Object.entries(DOWNLOADS)) this.emitFile({ type: 'asset', fileName, source: pack(join(root, folder)) });
    },
  };
}
