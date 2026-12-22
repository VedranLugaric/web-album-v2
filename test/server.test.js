import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { jpeg, newId, start } from './helper.js';

describe('server', () => {
  let s;
  before(async () => { s = await start(3901); });
  after(() => s.stop());

  const put = (id, size, body) => fetch(`${s.album}/photos/${id}/${size}`, { method: 'PUT', body });
  const list = async () => (await (await fetch(s.album)).json()).photos;
  async function upload(id = newId()) {
    assert.equal((await put(id, 'thumb', jpeg(1000))).status, 204);
    assert.equal((await put(id, 'view', jpeg(2000))).status, 204);
    assert.equal((await put(id, 'original', jpeg(300_000))).status, 201);
    return id;
  }

  test('guest uploads, sees photos newest first, and they survive a restart', async () => {
    const a = await upload();
    const b = await upload();
    assert.deepEqual(await list(), [b, a]);
    assert.equal((await (await fetch(`${s.album}/photos/${a}/view`)).arrayBuffer()).byteLength, 2000);
    await s.restart();
    assert.deepEqual(await list(), [b, a]);
  });

  test('repeating an upload neither duplicates nor overwrites', async () => {
    const id = await upload();
    const count = (await list()).length;
    assert.equal((await put(id, 'original', jpeg(5000))).status, 204);
    assert.equal((await put(id, 'view', jpeg(5000))).status, 204);
    assert.equal((await list()).length, count);
    assert.equal((await (await fetch(`${s.album}/photos/${id}/view`)).arrayBuffer()).byteLength, 2000);
  });

  test('rejects non-images, oversized files, missing previews and bad ids', async () => {
    assert.equal((await put(newId(), 'thumb', '<script>alert(1)</script>')).status, 415);
    assert.equal((await put(newId(), 'original', jpeg(1000))).status, 409);
    assert.equal((await put('..%2f..%2fevil', 'thumb', jpeg(1000))).status, 404);
    assert.equal((await put(newId(), 'constructor', jpeg(1000))).status, 404);
    const big = await put(newId(), 'thumb', jpeg(2 * 1024 * 1024)).catch(() => ({ status: 413 }));
    assert.equal(big.status, 413);
  });

  test('only the organizer can list, create, delete and download', async () => {
    const id = await upload();
    const headers = { cookie: s.cookie };
    for (const [url, method] of [[`${s.base}/api/albums`, 'GET'], [`${s.album}/zip`, 'GET'],
      [`${s.album}/photos/${id}`, 'DELETE']])
      assert.equal((await fetch(url, { method })).status, 401);
    assert.equal((await s.post('/api/albums', { name: 'x' })).status, 401);
    for (const [url, body] of [[s.album, { name: 'x' }], [`${s.album}/cover`, { photo: id }]])
      assert.equal((await fetch(url, { method: 'PUT', body: JSON.stringify(body) })).status, 401);
    assert.equal((await s.post('/api/login', { password: 'kriva' })).status, 401);
    assert.equal((await fetch(`${s.album}/photos/${id}/original`)).status, 404);

    const zip = Buffer.from(await (await fetch(`${s.album}/zip`, { headers })).arrayBuffer());
    assert.equal(zip.toString('latin1', 0, 2), 'PK');
    assert.ok(zip.includes(id));
    assert.equal((await fetch(`${s.album}/photos/${id}`, { method: 'DELETE', headers })).status, 204);
    assert.ok(!(await list()).includes(id));
  });

  test('organizer changes the details and the cover, also after a restart', async () => {
    const save = (url, body) => fetch(url, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', cookie: s.cookie }, body: JSON.stringify(body),
    });
    const details = async () => {
      const { name, subtitle, date, cover } = await (await fetch(s.album)).json();
      return { name, subtitle, date, cover };
    };
    const id = await upload();
    assert.equal((await save(s.album, { name: ' Iva i Luka ', subtitle: 'Uz more', date: '2027-06-05' })).status, 200);
    assert.equal((await save(`${s.album}/cover`, { photo: newId() })).status, 404);
    assert.equal((await save(`${s.album}/cover`, { photo: id })).status, 204);
    for (const wrong of [{ name: ' ' }, { name: 'x'.repeat(81) }, { name: 'x', subtitle: 'x'.repeat(81) }, { name: 'x', date: '5.6.2027.' }])
      assert.equal((await save(s.album, wrong)).status, 400);
    await s.restart();
    assert.deepEqual(await details(), { name: 'Iva i Luka', subtitle: 'Uz more', date: '2027-06-05', cover: id });
    await fetch(`${s.album}/photos/${id}`, { method: 'DELETE', headers: { cookie: s.cookie } });
    assert.equal((await details()).cover, null);
  });

  test('unknown album is 404', async () => {
    assert.equal((await fetch(`${s.base}/config.js`)).status, 200);
    assert.equal((await fetch(`${s.base}/api/albums/nema`)).status, 404);
  });
});
