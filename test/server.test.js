import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { device, jpeg, newId, start } from './helper.js';

describe('server', () => {
  let s;
  const iva = device('Iva Marić');
  before(async () => {
    s = await start(3901);
    assert.equal((await s.guest('POST', `${s.album}/guests`, iva)).status, 204);
  });
  after(() => s.stop());

  const put = (id, size, body) => fetch(`${s.album}/photos/${id}/${size}`, { method: 'PUT', body });
  const announce = (id, { secret } = iva) => s.guest('POST', `${s.album}/photos`, { id, secret });
  const album = async () => (await fetch(s.album)).json();
  const ids = async () => (await album()).photos.map((p) => p.id);
  async function by(id) {
    const { photos, guests } = await album();
    return guests[photos.find((p) => p.id === id).guest];
  }
  async function files(id) {
    assert.equal((await put(id, 'thumb', jpeg(1000))).status, 204);
    assert.equal((await put(id, 'view', jpeg(2000))).status, 204);
    assert.equal((await put(id, 'original', jpeg(300_000))).status, 201);
    return id;
  }
  async function upload(guest) {
    const id = newId();
    assert.equal((await announce(id, guest)).status, 204);
    return files(id);
  }

  test('guests add photos, everyone sees them signed and newest first, also after a restart', async () => {
    const petar = device('Petar');
    await s.guest('POST', `${s.album}/guests`, petar);
    const a = await upload();
    const b = await upload(petar);
    const check = async () => {
      assert.deepEqual(await ids(), [b, a]);
      assert.deepEqual([await by(a), await by(b)], ['Iva Marić', 'Petar']);
    };
    await check();
    assert.equal((await (await fetch(`${s.album}/photos/${a}/view`)).arrayBuffer()).byteLength, 2000);
    await s.restart();
    await check();
  });

  test('a new name appears on every photo from that device, and on no other', async () => {
    const [ana, other] = [device('Ana'), device('Ana')];
    for (const guest of [ana, other]) await s.guest('POST', `${s.album}/guests`, guest);
    const [mine, theirs] = [await upload(ana), await upload(other)];
    assert.equal((await s.guest('POST', `${s.album}/guests`, { ...ana, name: ' Ana\u202e  Horvat ' })).status, 204);
    for (const wrong of [{ ...ana, name: 'A' }, { ...ana, name: 'x'.repeat(41) }, { name: 'Ana' }, { secret: 'x', name: 'Ana' }])
      assert.equal((await s.guest('POST', `${s.album}/guests`, wrong)).status, 400);
    await s.restart();
    assert.deepEqual([await by(mine), await by(theirs)], ['Ana Horvat', 'Ana']);
    assert.ok(!fs.readFileSync(path.join(s.dir, s.album.split('/').at(-1), 'album.json'), 'utf8').includes(ana.secret));
  });

  test('many guests at once are all remembered', async () => {
    const crowd = Array.from({ length: 60 }, (_, i) => device(`Gost ${i}`));
    const added = await Promise.all(crowd.map(async (guest) => {
      assert.equal((await s.guest('POST', `${s.album}/guests`, guest)).status, 204);
      return upload(guest);
    }));
    await s.restart();
    const { photos, guests } = await album();
    assert.deepEqual(added.map((id) => guests[photos.find((p) => p.id === id).guest]), crowd.map((g) => g.name));
  });

  test('nothing is added without a name', async () => {
    const id = newId();
    assert.equal((await announce(id, device('Nitko'))).status, 403);
    assert.equal((await announce(id, {})).status, 401);
    for (const size of ['thumb', 'view', 'original']) assert.equal((await put(id, size, jpeg(1000))).status, 403);
  });

  test('repeating an upload neither duplicates nor overwrites', async () => {
    const id = await upload();
    const count = (await ids()).length;
    assert.equal((await announce(id)).status, 204);
    assert.equal((await put(id, 'original', jpeg(5000))).status, 204);
    assert.equal((await put(id, 'view', jpeg(5000))).status, 204);
    assert.equal((await ids()).length, count);
    assert.equal((await (await fetch(`${s.album}/photos/${id}/view`)).arrayBuffer()).byteLength, 2000);
  });

  test('rejects non-images, oversized files, missing previews and bad ids', async () => {
    const id = newId();
    await announce(id);
    assert.equal((await put(id, 'thumb', '<script>alert(1)</script>')).status, 415);
    assert.equal((await put(id, 'original', jpeg(1000))).status, 409);
    assert.equal((await put(id, 'constructor', jpeg(1000))).status, 404);
    assert.equal((await put('..%2f..%2fevil', 'thumb', jpeg(1000))).status, 404);
    assert.equal((await announce('../evil')).status, 400);
    const big = await put(id, 'thumb', jpeg(2 * 1024 * 1024)).catch(() => ({ status: 413 }));
    assert.equal(big.status, 413);
  });

  test('only the organizer can list, change, delete and download', async () => {
    const id = await upload();
    const name = s.album.split('/').at(-1);
    const forbidden = [['GET', '/api/albums'], ['POST', '/api/albums', { name: 'x' }], ['PUT', s.album, { name: 'x' }],
      ['PUT', `${s.album}/cover`, { photo: id }], ['DELETE', `${s.album}/photos`, { ids: [id] }], ['DELETE', s.album], ['GET', `${s.album}/zip`]];
    for (const [method, url, body] of forbidden) assert.equal((await s.guest(method, url, body)).status, 401, `${method} ${url}`);
    assert.equal((await fetch(`${s.album}/photos/${id}/original`)).status, 404);
    assert.equal((await fetch(`${s.album}/photos/${id}/original`, { headers: { cookie: s.cookie } })).status, 200);

    const zip = Buffer.from(await (await fetch(`${s.album}/zip`, { headers: { cookie: s.cookie } })).arrayBuffer());
    assert.equal(zip.toString('latin1', 0, 2), 'PK');
    assert.ok(zip.includes('0001 Iva Marić.jpg') && zip.includes('Petar.jpg'));
    assert.equal((await s.admin('DELETE', `${s.album}/photos`, { ids: [id, newId()] })).status, 204);
    assert.ok(!(await ids()).includes(id));
    for (const kind of ['thumb', 'view', 'original'])
      assert.ok(!fs.readdirSync(path.join(s.dir, name, kind)).some((file) => file.includes(id)));

    const other = (await (await s.admin('POST', '/api/albums', { name: 'Za brisanje' })).json()).id;
    assert.equal((await s.admin('DELETE', `/api/albums/${other}`)).status, 204);
    assert.equal((await fetch(`${s.base}/api/albums/${other}`)).status, 404);
    assert.ok(!fs.existsSync(path.join(s.dir, other)) && fs.existsSync(path.join(s.dir, name)));
  });

  test('organizer changes the details and the cover, also after a restart', async () => {
    const details = async () => {
      const { name, subtitle, date, cover, open } = await album();
      return { name, subtitle, date, cover, open };
    };
    const id = await upload();
    assert.equal((await s.admin('PUT', s.album, { name: ' Iva i Luka ', subtitle: 'Uz more', date: '2027-06-05' })).status, 200);
    assert.equal((await s.admin('PUT', `${s.album}/cover`, { photo: newId() })).status, 404);
    assert.equal((await s.admin('PUT', `${s.album}/cover`, { photo: id })).status, 204);
    for (const wrong of [{ name: ' ' }, { name: 'x'.repeat(81) }, { name: 'x', subtitle: 'x'.repeat(81) }, { name: 'x', date: '5.6.2027.' }])
      assert.equal((await s.admin('PUT', s.album, wrong)).status, 400);
    await s.restart();
    assert.deepEqual(await details(), { name: 'Iva i Luka', subtitle: 'Uz more', date: '2027-06-05', cover: id, open: true });
    await s.admin('DELETE', `${s.album}/photos`, { ids: [id] });
    assert.equal((await details()).cover, null);

    // The couple's own cover is not one of the photos, and a new one replaces it.
    const before = await ids();
    const covers = [newId(), newId()];
    for (const cover of covers) {
      assert.equal((await s.admin('POST', `${s.album}/photos`, { id: cover })).status, 204);
      await files(cover);
      assert.equal((await s.admin('PUT', `${s.album}/cover`, { photo: cover })).status, 204);
    }
    assert.equal((await details()).cover, covers[1]);
    assert.deepEqual(await ids(), before);
    assert.equal((await fetch(`${s.album}/photos/${covers[0]}/view`)).status, 404);
  });

  test('a closed album takes nothing more from guests', async () => {
    const id = newId();
    await announce(id);
    await s.admin('PUT', s.album, { name: 'Ana i Marko', open: false });
    assert.equal((await album()).open, false);
    assert.equal((await announce(newId())).status, 403);
    assert.equal((await put(id, 'thumb', jpeg(1000))).status, 403);
    const known = Object.keys((await album()).guests).length;
    assert.equal((await s.guest('POST', `${s.album}/guests`, device('Kasni gost'))).status, 204);
    await s.guest('POST', `${s.album}/guests`, { ...iva, name: 'Iva Horvat' }); // a name can still be changed
    const { guests } = await album();
    assert.deepEqual([Object.keys(guests).length, Object.values(guests).includes('Iva Horvat')], [known, true]);
    await s.guest('POST', `${s.album}/guests`, iva);
    await s.admin('PUT', s.album, { name: 'Ana i Marko', open: true });
    await files(id);
  });

  test('a sign-in ends on request, and guessing the password is stopped', async () => {
    const login = (password) => s.guest('POST', '/api/login', { password });
    const cookie = (await login('test-lozinka')).headers.get('set-cookie');
    assert.match(cookie, /HttpOnly; SameSite=Strict/);
    const list = () => fetch(`${s.base}/api/albums`, { headers: { cookie: cookie.split(';')[0] } });
    assert.equal((await list()).status, 200);
    await fetch(`${s.base}/api/logout`, { method: 'POST', headers: { cookie: cookie.split(';')[0] } });
    assert.equal((await list()).status, 401);
    for (let i = 0; i < 10; i++) assert.equal((await login('kriva')).status, 401);
    assert.equal((await login('test-lozinka')).status, 429);
    assert.equal((await s.admin('GET', `${s.album}/zip`)).status, 200); // the one already signed in is not disturbed
  });

  test('unknown album is 404 and pages cannot be framed', async () => {
    const page = await fetch(`${s.base}/`);
    assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal((await fetch(`${s.base}/config.js`)).status, 200);
    assert.equal((await fetch(`${s.base}/api/albums/nema`)).status, 404);
  });
});

test('behind HTTPS the cookie is locked to it and guesses are counted per visitor', async () => {
  const s = await start(3903, { BASE_URL: 'https://album.example.com' }).catch((err) => err);
  try {
    assert.match(s.cookie, /^__Host-session=/);
    const login = (password, ip) => s.guest('POST', '/api/login', { password }, { 'X-Forwarded-For': ip });
    assert.equal((await fetch(s.base)).headers.get('strict-transport-security'), 'max-age=31536000');
    for (let i = 0; i < 10; i++) await login('kriva', '203.0.113.7');
    assert.equal((await login('test-lozinka', '203.0.113.7')).status, 429);
    assert.equal((await login('test-lozinka', '203.0.113.8')).status, 204);
  } finally {
    await s.stop();
  }
});
