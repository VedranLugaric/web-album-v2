// Runs the browser's own backend-supabase.js against the fake Supabase.
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { newId, jpeg } from './helper.js';
import { startFake, tokens } from './fake-supabase.js';
import config from '../docs/config.js';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k),
};

describe('supabase', () => {
  let fake, api, album;
  before(async () => {
    fake = await startFake();
    Object.assign(config, { url: fake.url, key: 'sb_publishable_test' });
    api = await import('../docs/backend-supabase.js');
    await api.login('a@example.com', 'test-lozinka');
    album = await api.saveAlbum({ name: '  Ana i Marko ', subtitle: ' Uz more ', date: '' });
  });
  beforeEach(() => store.clear()); // every test starts as a guest
  after(() => fake.stop());

  const login = () => api.login('a@example.com', 'test-lozinka');
  async function add() {
    const id = newId();
    await api.upload(album, id, 'thumb', jpeg(1000));
    await api.upload(album, id, 'view', jpeg(2000));
    return id;
  }
  const raw = (path, token, options = {}) => fetch(fake.url + path, {
    ...options, headers: { ...(token && { Authorization: `Bearer ${token}` }) },
  });

  test('guest uploads and sees photos newest first, incrementally', async () => {
    const a = await add();
    assert.deepEqual(await api.getAlbum(album), {
      name: 'Ana i Marko', subtitle: 'Uz more', date: null, cover: null, photos: [a], admin: false,
    });
    const b = await add();
    assert.deepEqual((await api.getAlbum(album)).photos, [b, a]);
    assert.equal((await fetch(api.photoUrl(album, a, 'view'))).status, 200);
  });

  test('half-uploaded photo is not listed and a repeated upload is accepted once', async () => {
    const count = (await api.getAlbum(album)).photos.length;
    const id = newId();
    await api.upload(album, id, 'thumb', jpeg(1000));
    assert.equal((await api.getAlbum(album)).photos.length, count);
    await api.upload(album, id, 'thumb', jpeg(1000));
    await api.upload(album, id, 'view', jpeg(1000));
    await api.upload(album, id, 'view', jpeg(9999));
    assert.equal((await api.getAlbum(album)).photos.length, count + 1);
    assert.equal((await (await fetch(api.photoUrl(album, id, 'view'))).arrayBuffer()).byteLength, 1000);
  });

  test('uploads outside an existing album are refused', async () => {
    await assert.rejects(api.upload('0'.repeat(24), newId(), 'view', jpeg(1000)), { status: 403 });
    await assert.rejects(api.upload(album, newId(), 'original', jpeg(1000)), { status: 403 });
    await assert.rejects(api.upload(album, 'evil', 'view', jpeg(1000)), { status: 403 });
    assert.equal(await api.getAlbum('0'.repeat(24)), null);
  });

  test('guests and strangers with an account cannot list, create or delete', async () => {
    const id = await add();
    for (const token of [undefined, tokens.stranger]) {
      for (const table of ['v2_albums', 'v2_admins']) assert.equal((await raw(`/rest/v1/${table}`, token)).status, 403);
      for (const [fn, body] of [['v2_list_albums', {}], ['v2_set_cover', { p_album: album, p_photo: id }],
        ['v2_save_album', { p_album: album, p_name: 'x', p_subtitle: '', p_date: null }]])
        assert.equal((await raw(`/rest/v1/rpc/${fn}`, token, { method: 'POST', body: JSON.stringify(body) })).status, 403);
      const body = JSON.stringify({ prefixes: [`${album}/view/${id}.jpg`] });
      assert.deepEqual(await (await raw('/storage/v1/object/photos-v2', token, { method: 'DELETE', body })).json(), []);
    }
    assert.ok((await api.getAlbum(album)).photos.includes(id));
    await assert.rejects(api.listAlbums(), { status: 401 });
    await assert.rejects(api.login('a@example.com', 'kriva'), { message: 'Pogrešan e-mail ili lozinka.' });
  });

  test('organizer deletes a photo and guests stop seeing it', async () => {
    const id = await add();
    const seen = (await api.getAlbum(album)).photos.length;
    await login();
    await api.deletePhoto(album, id);
    const { photos } = await api.getAlbum(album);
    assert.equal(photos.length, seen - 1);
    assert.ok(!photos.includes(id));
    assert.equal((await api.listAlbums())[0].count, photos.length);
  });

  test('organizer changes the details and the cover', async () => {
    const id = await add();
    await login();
    assert.equal(await api.saveAlbum({ id: album, name: 'Iva i Luka', subtitle: '', date: '2027-06-05' }), album);
    await api.setCover(album, id);
    const details = ({ name, subtitle, date, cover }) => ({ name, subtitle, date, cover });
    const expected = { name: 'Iva i Luka', subtitle: '', date: '2027-06-05', cover: id };
    assert.deepEqual(details(await api.getAlbum(album)), expected);
    assert.deepEqual((await api.listAlbums()).map(details), [expected]);
    await api.deletePhoto(album, id);
    assert.equal((await api.getAlbum(album)).cover, null);
    assert.equal((await api.listAlbums())[0].cover, null);
  });

  test('uploads stop before the free storage is used up', async () => {
    await fake.db.exec(`insert into storage.objects (bucket_id, name, metadata) values ('any-bucket', 'big', '{"size": 950000000}')`);
    await assert.rejects(add(), { status: 403 });
    await fake.db.exec(`delete from storage.objects where name = 'big'`);
    await add();
  });
});
