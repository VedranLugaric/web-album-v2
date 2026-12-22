import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const jpeg = (bytes) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(bytes - 4)]);
export const newId = () => `${crypto.randomBytes(16).toString('hex')}_800x600`;
export const device = (name) => ({ secret: crypto.randomBytes(32).toString('hex'), name });

export async function start(port, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'web-album-'));
  const base = `http://127.0.0.1:${port}`;
  let child;
  let cookie;
  const send = (method, url, body, headers = { cookie }) => fetch(url.startsWith('http') ? url : base + url, {
    method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const run = async () => {
    child = spawn(process.execPath, ['server.js'], {
      env: { ...process.env, PORT: port, DATA_DIR: dir, ADMIN_PASSWORD: 'test-lozinka', BASE_URL: '', ...env },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    await once(child.stdout, 'data');
    cookie = (await send('POST', '/api/login', { password: 'test-lozinka' }, {})).headers.get('set-cookie').split(';')[0];
  };
  const halt = async () => { child.kill(); await once(child, 'exit'); };
  await run();
  const { id } = await (await send('POST', '/api/albums', { name: 'Ana i Marko' })).json();
  return {
    base, dir, album: `${base}/api/albums/${id}`, page: `${base}/album.html`,
    admin: send,
    guest: (method, url, body, headers = {}) => send(method, url, body, headers),
    get cookie() { return cookie; },
    restart: async () => { await halt(); await run(); },
    stop: async () => { await halt(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}
