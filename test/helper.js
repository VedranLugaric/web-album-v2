import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const jpeg = (bytes) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(bytes - 4)]);
export const newId = () => `${crypto.randomBytes(16).toString('hex')}_800x600`;

export async function start(port) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-album-'));
  const base = `http://127.0.0.1:${port}`;
  let child;
  const run = async () => {
    child = spawn(process.execPath, ['server.js'], {
      env: { ...process.env, PORT: port, DATA_DIR: dir, ADMIN_PASSWORD: 'test-lozinka', BASE_URL: '' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    await once(child.stdout, 'data');
  };
  const halt = async () => { child.kill(); await once(child, 'exit'); };
  await run();
  const post = (url, body, cookie = '') => fetch(base + url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body),
  });
  const cookie = (await post('/api/login', { password: 'test-lozinka' })).headers.get('set-cookie').split(';')[0];
  const { id } = await (await post('/api/albums', { name: 'Ana i Marko' }, cookie)).json();
  return {
    base, dir, post, cookie, album: `${base}/api/albums/${id}`, page: `${base}/album.html`,
    restart: async () => { await halt(); await run(); },
    stop: async () => { await halt(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}
