// Tiny local server for the step 0 camera test. Serves this folder on localhost (a secure
// context, so the camera works) and saves results to Desktop\camera-test-results.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outRoot = path.join(os.homedir(), 'Desktop', 'camera-test-results');
const PORT = 8787 + 13;
const files = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/worker.js': ['worker.js', 'text/javascript'],
  '/mediabunny.mjs': ['node_modules/mediabunny/dist/bundles/mediabunny.mjs', 'text/javascript'],
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'POST' && url.pathname === '/save') {
    const safe = (s) => String(s || '').replace(/[^\w.-]/g, '_');
    const dir = path.join(outRoot, safe(url.searchParams.get('folder')));
    const name = safe(url.searchParams.get('name'));
    if (!name) { res.writeHead(400).end('missing name'); return; }
    fs.mkdirSync(dir, { recursive: true });
    const out = fs.createWriteStream(path.join(dir, name));
    req.pipe(out);
    out.on('finish', () => {
      console.log('saved', path.join(dir, name));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ folder: dir }));
    });
    out.on('error', (err) => res.writeHead(500).end(String(err)));
    return;
  }
  const f = files[url.pathname];
  if (!f) { res.writeHead(404).end('not found'); return; }
  res.writeHead(200, { 'content-type': f[1], 'cache-control': 'no-store' });
  fs.createReadStream(path.join(here, f[0])).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  const url = `http://localhost:${PORT}/`;
  console.log(`Camera test running at ${url}`);
  console.log('Keep this window open until the test says "Done". Close it afterwards.');
  if (!process.argv.includes('--no-open')) {
    const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
    if (fs.existsSync(chrome)) spawn(chrome, ['--new-window', url], { detached: true, stdio: 'ignore' }).unref();
    else spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  }
});
