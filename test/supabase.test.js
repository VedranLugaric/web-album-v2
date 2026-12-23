// Runs the browser's own backend-supabase.js against the fake Supabase.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { newId, jpeg } from './helper.js';
import { CODE, startFake } from './fake-supabase.js';
import config from '../docs/config.js';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k),
};

describe('supabase', () => {
  let fake, api, album;
  const device = (name) => ({ secret: crypto.randomBytes(32).toString('hex'), name });
  const iva = device('Iva Marić');
  before(async () => {
    fake = await startFake();
    Object.assign(config, { url: fake.url, key: 'sb_publishable_test' });
    api = await import('../docs/backend-supabase.js');
    await login();
    album = await api.saveAlbum({ name: '  Ana i Marko ', subtitle: ' Uz more ', date: '', open: true });
    await api.join(album, iva);
  });
  beforeEach(() => store.clear()); // every test starts as a guest
  after(() => fake.stop());

  const login = (email = 'a@example.com', password = 'test-lozinka') => api.login(email, password);
  const token = () => JSON.parse(store.get('web-album-session')).access_token;
  async function add(guest = iva, to = album) {
    const id = newId();
    await api.addPhoto(to, id, guest?.secret ?? null);
    await api.upload(to, id, 'thumb', jpeg(1000));
    await api.upload(to, id, 'view', jpeg(2000));
    return id;
  }
  const ids = async (of = album) => (await api.getAlbum(of)).photos.map((p) => p.id);
  // Who added the photo, as every visitor sees it.
  async function by(id, of = album) {
    const { photos, guests } = await api.getAlbum(of);
    return guests[photos.find((p) => p.id === id).guest];
  }
  const raw = (path, token, options = {}) => fetch(fake.url + path, {
    ...options, headers: { ...(token && { Authorization: `Bearer ${token}` }) },
  });

  test('guest adds photos and everyone sees them newest first, signed and incrementally', async () => {
    const a = await add();
    const { photos: [{ guest }], ...rest } = await api.getAlbum(album);
    assert.deepEqual([rest.name, rest.subtitle, rest.date, rest.cover, rest.open, rest.admin, rest.guests],
      ['Ana i Marko', 'Uz more', null, null, true, false, { [guest]: 'Iva Marić' }]);
    const petar = device('Petar');
    await api.join(album, petar);
    const b = await add(petar);
    assert.deepEqual(await ids(), [b, a]);
    assert.deepEqual([await by(a), await by(b)], ['Iva Marić', 'Petar']);
    assert.equal((await fetch(api.photoUrl(album, a, 'view'))).status, 200);
  });

  test('a new name appears on every photo from that device, and on no other', async () => {
    await login();
    const second = await api.saveAlbum({ name: 'Drugi album', subtitle: '', date: '', open: true });
    const [ana, other] = [device('Ana'), device('Ana')];
    for (const guest of [ana, other]) await api.join(album, guest);
    await api.join(second, ana);
    const [mine, theirs, elsewhere] = [await add(ana), await add(other), await add(ana, second)];
    await api.join(album, { ...ana, name: ' Ana\u202e \u200b Horvat\n' });
    assert.deepEqual([await by(mine), await by(elsewhere, second), await by(theirs)], ['Ana Horvat', 'Ana Horvat', 'Ana']);
    for (const name of ['', 'A', ' \u200b ', 'x'.repeat(41)]) await assert.rejects(api.join(album, { ...ana, name }), { status: 400 });
    await assert.rejects(api.join(album, { secret: 'kratko', name: 'Ana' }), { status: 400 });
    assert.equal(await by(mine), 'Ana Horvat');
    assert.ok(!JSON.stringify(await api.getAlbum(album)).includes(ana.secret));
    assert.ok(!JSON.stringify((await fake.db.query('select * from album.guests')).rows).includes(ana.secret));
  });

  test('nothing is added without a name', async () => {
    const id = newId();
    await assert.rejects(api.addPhoto(album, id, device('').secret), { message: 'Upišite ime pa pokušajte ponovno.' });
    await assert.rejects(api.addPhoto(album, id, null), { status: 401 });
    for (const size of ['thumb', 'view']) await assert.rejects(api.upload(album, id, size, jpeg(1000)), { status: 403 });
  });

  test('half-uploaded photo is not listed and a repeated upload is accepted once', async () => {
    const count = (await ids()).length;
    const id = newId();
    for (let i = 0; i < 2; i++) {
      await api.addPhoto(album, id, iva.secret);
      await api.upload(album, id, 'thumb', jpeg(1000));
      assert.equal((await ids()).length, count);
    }
    await api.upload(album, id, 'view', jpeg(1000));
    await api.upload(album, id, 'view', jpeg(9999));
    assert.equal((await ids()).length, count + 1);
    assert.equal((await (await fetch(api.photoUrl(album, id, 'view'))).arrayBuffer()).byteLength, 1000);
  });

  test('uploads outside the place prepared for the photo are refused', async () => {
    const id = newId();
    await api.addPhoto(album, id, iva.secret);
    await assert.rejects(api.upload('0'.repeat(24), id, 'view', jpeg(1000)), { status: 403 });
    await assert.rejects(api.upload(album, id, 'original', jpeg(1000)), { status: 403 });
    await assert.rejects(api.addPhoto(album, 'evil', iva.secret), { status: 400 });
    await assert.rejects(api.join('0'.repeat(24), iva), { message: 'Album ne postoji.' });
    assert.equal(await api.getAlbum('0'.repeat(24)), null);
  });

  test('guests and strangers with an account reach neither the tables nor the organizer\'s functions', async () => {
    const id = await add();
    for (const token of [undefined, fake.stranger]) {
      for (const [fn, body] of [['list', {}], ['sweep', {}], ['delete', { p_album: album }], ['set_cover', { p_album: album, p_photo: id }],
        ['delete_photos', { p_album: album, p_photos: [id] }], ['admins', {}], ['remove_admin', { p_email: 'a@example.com' }],
        ['add_admin', { p_email: 'x@example.com', p_password: 'duga lozinka' }], ['hand_over', { p_email: 'a@example.com' }],
        ['save', { p_album: album, p_name: 'x', p_subtitle: '', p_date: null, p_open: true }]])
        assert.equal((await raw(`/rest/v1/rpc/album_${fn}`, token, { method: 'POST', body: JSON.stringify(body) })).status, 403, fn);
      for (const sql of ['select * from album.albums', 'select * from album.guests', 'delete from album.photos', 'update album.guests set name = $$x$$',
        'insert into album.admins select $$00000000-0000-0000-0000-000000000002$$::uuid', 'select album.key($$x$$)', 'select album.require_admin()'])
        await assert.rejects(fake.as(token, (tx) => tx.query(sql)), { code: '42501' }, sql);
      assert.deepEqual((await fake.as(token, (tx) => tx.query('select * from storage.objects'))).rows, []);
      const body = JSON.stringify({ prefixes: [`${album}/view/${id}.jpg`] });
      assert.deepEqual(await (await raw('/storage/v1/object/album-photos', token, { method: 'DELETE', body })).json(), []);
    }
    assert.ok((await ids()).includes(id));
    await assert.rejects(api.listAlbums(), { status: 401 });
    await assert.rejects(api.login('a@example.com', 'kriva'), { message: 'Pogrešan e-mail ili lozinka.' });
  });

  test('organizer deletes photos and a whole album together with their files', async () => {
    const [a, b, c] = [await add(), await add(), await add()];
    await login();
    await api.deletePhotos(album, [a, b]);
    const left = await ids();
    assert.ok(left.includes(c) && !left.includes(a) && !left.includes(b));
    assert.equal(fake.files.has(`${album}/view/${a}.jpg`), false);
    assert.equal(fake.files.has(`${album}/thumb/${b}.jpg`), false);
    assert.equal((await api.listAlbums()).albums.find((x) => x.id === album).count, left.length);

    const gone = await api.saveAlbum({ name: 'Za brisanje', subtitle: '', date: '', open: true });
    await api.join(gone, iva);
    await add(iva, gone);
    await api.deleteAlbum(gone);
    assert.equal(await api.getAlbum(gone), null);
    assert.deepEqual([...fake.files.keys()].filter((name) => name.startsWith(gone)), []);
    assert.ok((await ids()).includes(c));
  });

  test('organizer changes the details and the cover; the couple\'s own cover is not one of the photos', async () => {
    const id = await add();
    await login();
    assert.equal(await api.saveAlbum({ id: album, name: 'Iva i Luka', subtitle: '', date: '2027-06-05', open: true }), album);
    await api.setCover(album, id);
    const details = ({ name, subtitle, date, cover }) => ({ name, subtitle, date, cover });
    const listed = async () => (await api.listAlbums()).albums.find((x) => x.id === album);
    const expected = { name: 'Iva i Luka', subtitle: '', date: '2027-06-05', cover: id };
    assert.deepEqual(details(await api.getAlbum(album)), expected);
    assert.deepEqual(details(await listed()), expected);
    await api.deletePhotos(album, [id]);
    assert.equal((await api.getAlbum(album)).cover, null);
    assert.equal((await listed()).cover, null);

    const before = await ids();
    const own = await add(null);
    await api.setCover(album, own);
    assert.equal((await api.getAlbum(album)).cover, own);
    assert.deepEqual(await ids(), before);
    assert.equal((await listed()).count, before.length);
  });

  test('a closed album takes nothing more from guests', async () => {
    const id = newId();
    await api.addPhoto(album, id, iva.secret);
    await login();
    const { name, subtitle, date } = await api.getAlbum(album);
    const save = (open) => api.saveAlbum({ id: album, name, subtitle, date, open });
    await save(false);
    assert.equal((await api.getAlbum(album)).open, false);
    await assert.rejects(api.addPhoto(album, newId(), iva.secret), { message: 'Dodavanje slika u ovaj album je završeno.' });
    await assert.rejects(api.upload(album, id, 'view', jpeg(1000)), { status: 403 });
    const late = device('Kasni gost');
    await api.join(album, late);
    await assert.rejects(api.addPhoto(album, newId(), late.secret), { message: 'Dodavanje slika u ovaj album je završeno.' });
    assert.equal((await fake.db.query("select 1 from album.guests where name = 'Kasni gost'")).rows.length, 0);
    await api.join(album, { ...iva, name: 'Iva Horvat' }); // a name can still be changed
    assert.ok(Object.values((await api.getAlbum(album)).guests).includes('Iva Horvat'));
    await api.join(album, iva);
    await add(null); // the organizer can still change the cover
    await save(true);
    await add();
  });

  test('uploads stop before the free storage is used up', async () => {
    await fake.db.exec(`insert into storage.objects (bucket_id, name, metadata) values ('any-bucket', 'big', '{"size": 950000000}')`);
    await assert.rejects(add(), { message: 'Album je pun ili zatvoren.' });
    await fake.db.exec(`delete from storage.objects where name = 'big'`);
    await add();
  });

  test('with two-step sign-in the password alone opens nothing', async () => {
    assert.equal(await login(), true);
    const passwordOnly = token();
    assert.equal(await api.twoStep.current(), null);
    const { id, uri, secret } = await api.twoStep.start();
    assert.ok(uri.includes(secret));
    await assert.rejects(api.twoStep.finish(id, '000000'), { message: /Kod nije točan/ });
    assert.equal((await raw('/rest/v1/rpc/album_list', passwordOnly, { method: 'POST', body: '{}' })).status, 200);
    await api.twoStep.finish(id, CODE);
    assert.equal(await api.twoStep.current(), id);
    assert.ok((await api.listAlbums()).albums.length);

    store.clear();
    assert.equal(await login(), false);
    await assert.rejects(api.listAlbums(), { status: 401 });
    assert.equal((await raw('/rest/v1/rpc/album_list', passwordOnly, { method: 'POST', body: '{}' })).status, 403);
    await assert.rejects(api.confirmLogin('000000'), { message: /Kod nije točan/ });
    await api.confirmLogin(CODE);
    assert.ok((await api.listAlbums()).albums.length);

    // the password and another organizer ask for the code as well
    const proof = { email: 'a@example.com', password: 'test-lozinka', code: '000000' };
    await assert.rejects(api.changePassword(proof, 'nova duga lozinka'), { message: /Kod nije točan/ });
    await assert.rejects(api.admins.add(proof, 'ana@example.com', 'duga lozinka'), { message: /Kod nije točan/ });
    await api.admins.add({ ...proof, code: CODE }, 'ana@example.com', 'duga lozinka');
    await api.admins.remove('ana@example.com');
    await api.changePassword({ ...proof, code: CODE }, 'nova duga lozinka');
    await api.changePassword({ ...proof, code: CODE, password: 'nova duga lozinka' }, 'test-lozinka');
    await api.twoStep.stop(id);
    assert.equal(await login(), true);
  });

  test('a new password needs the old one and signs out the other devices at once', async () => {
    await login();
    const elsewhere = token();
    const change = (password, next) => api.changePassword({ email: 'a@example.com', password }, next);
    await assert.rejects(change('kriva', 'nova duga lozinka'), { message: 'Vaša lozinka nije točna.' });
    await assert.rejects(change('test-lozinka', 'test-lozinka'), { message: /drugačija/ });
    await assert.rejects(change('test-lozinka', 'kratka'), { message: /barem 12/ });
    const list = async (as) => (await raw('/rest/v1/rpc/album_list', as, { method: 'POST', body: '{}' })).status;
    assert.equal(await list(elsewhere), 200);
    await change('test-lozinka', 'nova duga lozinka');
    assert.equal(await list(elsewhere), 403);
    assert.ok((await api.listAlbums()).albums);
    await assert.rejects(login(), { message: 'Pogrešan e-mail ili lozinka.' });
    await login('a@example.com', 'nova duga lozinka');
    await change('nova duga lozinka', 'test-lozinka');
  });

  test('the main organizer adds others, who run the albums but not each other', async () => {
    await login();
    assert.equal((await api.listAlbums()).main, true);
    const me = { email: 'a@example.com', password: 'test-lozinka' };
    for (const [email, password] of [['ana@example', 'duga lozinka'], ['', 'duga lozinka'], ['ana@example.com', 'kratka'],
      ['ana@example.com', 'č'.repeat(37)], ['A@example.com', 'duga lozinka']])
      await assert.rejects(api.admins.add(me, email, password), { status: 400 }, `${email} ${password}`);
    await assert.rejects(api.admins.add({ ...me, password: 'kriva' }, 'ana@example.com', 'duga lozinka'), { message: 'Vaša lozinka nije točna.' });
    await api.admins.add(me, ' Ana@Example.com ', 'duga lozinka');
    assert.deepEqual(await api.admins.list(), [{ email: 'a@example.com', main: true }, { email: 'ana@example.com', main: false }]);

    // a computer left signed in is not enough for another one
    const old = token();
    fake.claims.get(old).amr[0].timestamp -= 600;
    const body = JSON.stringify({ p_email: 'eva@example.com', p_password: 'duga lozinka' });
    assert.deepEqual((await (await raw('/rest/v1/rpc/album_add_admin', old, { method: 'POST', body })).json()).message, 'Upišite ponovno svoju lozinku.');

    await login('ana@example.com', 'duga lozinka');
    const ana = token();
    const { main, albums } = await api.listAlbums();
    assert.equal(main, false);
    assert.ok(albums.some((a) => a.id === album));
    await api.deleteAlbum(await api.saveAlbum({ name: 'Anin album', subtitle: '', date: '', open: true }));
    await assert.rejects(api.admins.list(), { status: 403 });
    await assert.rejects(api.admins.remove('a@example.com'), { status: 403 });
    await assert.rejects(api.admins.add({ email: 'ana@example.com', password: 'duga lozinka' }, 'eva@example.com', 'duga lozinka'), { status: 403 });
    await api.changePassword({ email: 'ana@example.com', password: 'duga lozinka' }, 'Anina nova lozinka');

    await login();
    await api.admins.remove('a@example.com'); // the main one stays
    await api.admins.remove('ana@example.com');
    assert.deepEqual(await api.admins.list(), [{ email: 'a@example.com', main: true }]);
    assert.equal((await raw('/rest/v1/rpc/album_list', ana, { method: 'POST', body: '{}' })).status, 403);
    await assert.rejects(login('ana@example.com', 'Anina nova lozinka'), { message: 'Pogrešan e-mail ili lozinka.' });
    assert.equal((await fake.db.query('select 1 from auth.identities')).rows.length, 0);
  });

  test('the main organizer hands the role over to one of the others and becomes one of them', async () => {
    const [me, ana] = [{ email: 'a@example.com', password: 'test-lozinka' }, { email: 'ana@example.com', password: 'duga lozinka' }];
    const [mine, hers] = [me, ana].map(({ email }) => [{ email, main: true }, { email: email === me.email ? ana.email : me.email, main: false }]);
    await login();
    const early = { message: /tek kad se taj administrator prvi put prijavi/ };
    await assert.rejects(api.admins.handOver(me, ana.email), early); // there is no such organizer
    await api.admins.add(me, ana.email, ana.password);
    await assert.rejects(api.admins.handOver(me, ana.email), early);
    await assert.rejects(fake.db.query('update album.admins set main = true'), { code: '23505' });
    await login(ana.email, ana.password);
    await assert.rejects(api.admins.handOver(ana, ana.email), { status: 403 });

    await login();
    await assert.rejects(api.admins.handOver({ ...me, password: 'kriva' }, ana.email), { message: 'Vaša lozinka nije točna.' });
    const old = token();
    fake.claims.get(old).amr[0].timestamp -= 600;
    const body = JSON.stringify({ p_email: ana.email });
    assert.equal((await (await raw('/rest/v1/rpc/album_hand_over', old, { method: 'POST', body })).json()).message, 'Upišite ponovno svoju lozinku.');
    assert.deepEqual(await api.admins.list(), mine);

    await api.admins.handOver(me, ana.email);
    const { main, albums } = await api.listAlbums();
    assert.equal(main, false);
    assert.ok(albums.some((a) => a.id === album));
    await assert.rejects(api.admins.list(), { status: 403 });
    await assert.rejects(api.admins.remove(ana.email), { status: 403 });
    await assert.rejects(api.admins.handOver(me, me.email), { status: 403 }); // nobody takes it back alone

    await login(ana.email, ana.password);
    assert.deepEqual(await api.admins.list(), hers);
    await api.admins.handOver(ana, me.email);
    await login();
    await api.admins.remove(ana.email);
  });

  test('the organizer is signed out on request and after half a day without use', async () => {
    await login();
    assert.equal((await api.getAlbum(album)).admin, true);
    const [key] = store.keys();
    store.set(key, JSON.stringify({ ...JSON.parse(store.get(key)), used: Date.now() - 13 * 3600_000 }));
    assert.equal((await api.getAlbum(album)).admin, false);
    await assert.rejects(api.listAlbums(), { status: 401 });
    await login();
    await api.logout();
    assert.equal(store.size, 0);
    assert.equal((await api.getAlbum(album)).admin, false);
  });
});
