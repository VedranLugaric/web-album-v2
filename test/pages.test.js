import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import * as demo from '../docs/backend-demo.js';
import config from '../docs/config.js';
import { collect } from '../docs/photo.js';
import { cleanName, dateText, fileSize, guestCount, photoCount, ratio, signatures, signedBy, splitNames, swiped } from '../docs/text.js';
import { entryName } from '../docs/zip.js';
import { stamped } from '../stamp.js';

const docs = new URL('../docs/', import.meta.url);
const read = (file) => fs.readFileSync(new URL(file, docs), 'utf8');

test('counts, names, dates and shapes', () => {
  assert.deepEqual([1, 2, 5, 11, 12, 21, 23, 112].map(photoCount),
    ['1 slika', '2 slike', '5 slika', '11 slika', '12 slika', '21 slika', '23 slike', '112 slika']);
  assert.deepEqual([1, 3, 5, 11, 21].map(guestCount), ['1 gost', '3 gosta', '5 gostiju', '11 gostiju', '21 gost']);
  assert.deepEqual([0, 56_100_000, 950_000_000, 1_500_000_000].map(fileSize), ['0 MB', '57 MB', '950 MB', '1,5 GB']);
  assert.deepEqual(splitNames('Ana i Marko'), ['Ana', 'i', 'Marko']);
  assert.deepEqual(splitNames(' Ivana & Ivan Horvat '), ['Ivana', '&', 'Ivan Horvat']);
  assert.deepEqual(splitNames('Vjenčanje Horvat'), ['Vjenčanje Horvat']);
  assert.equal(dateText('2026-09-12'), '12. rujna 2026.');
  assert.equal(dateText(null), '');
  assert.deepEqual(['a_1200x800', 'a_100x900', 'a_900x100', 'a_0x0'].map(ratio), [1.5, 0.5, 2, 1]);
});

test('photos are listed by the name of who added them, also from two phones', () => {
  const album = { photos: [5, 1, 4, 2, 3, 0].map((guest, id) => ({ id, guest })), guests: { 0: '', 1: 'Šime', 2: 'Čedo', 3: 'Dora', 4: 'Šime', 5: 'Ana' } };
  assert.deepEqual([...signatures(album)], [['Ana', 1], ['Čedo', 1], ['Dora', 1], ['Šime', 2]]);
  assert.deepEqual(signedBy(album, 'Šime').map((p) => p.id), [1, 2]);
  assert.equal(signedBy(album, '').length, 6);
});

test('guest names keep letters and emoji but nothing invisible, and cannot leave the ZIP folder', () => {
  assert.deepEqual(['  Ana \u202e Horvat\u200b ', 'a\u0000b\tc', '👩‍🎨 Iva', 'c\u030care', null].map(cleanName),
    ['Ana Horvat', 'a b c', '👩‍🎨 Iva', 'čare', '']);
  assert.deepEqual(['Iva Marić', '../../x', 'a/b:c', '..', undefined].map((name, i) => entryName(i, name)),
    ['0001 Iva Marić', '0002 x', '0003 abc', '0004 gost', '0005 gost']);
});

test('a photo that the phone announces as longer than it is gets read up to its real end', async () => {
  const real = Uint8Array.from({ length: 2_500_001 }, (_, i) => i % 251);
  const announced = (size) => ({ slice: (from, to) => ({ arrayBuffer: async () => {
    if (Math.min(to, size) > real.length) throw new Error('NotReadableError');
    return real.slice(from, Math.min(to, size)).buffer;
  } }) });
  for (const size of [real.length, real.length + 1, 9_000_000]) {
    assert.deepEqual(new Uint8Array(await (await collect(announced(size))).arrayBuffer()), real);
  }
  assert.equal((await collect(announced(0))).size, 0);
});

test('a photo goes on after a flick or a third of the way, and stays when the finger changes its mind', () => {
  assert.equal(swiped(-140, 0, 390), 1);
  assert.equal(swiped(140, 0, 390), -1);
  assert.equal(swiped(-120, 0, 390), 0);
  assert.equal(swiped(-30, -0.5, 390), 1);
  assert.equal(swiped(-200, 0.5, 390), 0);
});

test('the pages allow only themselves and the configured database', () => {
  for (const page of ['index.html', 'album.html']) {
    const html = read(page);
    const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
    assert.ok(policy.startsWith("default-src 'none'"));
    assert.deepEqual([...new Set(policy.match(/https?:[^ ;]+/g))], [config.url], page);
    assert.doesNotMatch(policy, /unsafe|\*/);
    assert.doesNotMatch(html, / style=| on\w+=|<script(?! (type="module" )?src=)/, page); // the policy would block these
  }
});

test('every file the pages refer to exists', async () => {
  const refs = ['index.html', 'album.html', 'style.css'].flatMap((page) =>
    [...read(page).matchAll(/(?:src|srcset|href)="([^"]+)"|url\(([^)"]+)\)/g)].map((m) => m[1] ?? m[2]));
  let album;
  for (let i = 0; i < 12; i++) album = await demo.getAlbum();
  for (const { id, guest } of album.photos) {
    assert.ok(album.guests[guest]);
    refs.push(demo.photoUrl('primjer', id, 'thumb'), demo.photoUrl('primjer', id, 'view'));
  }
  assert.equal(album.photos.length, 12);
  const local = refs.filter((ref) => !/^(https?:|#|%23)/.test(ref)).map((ref) => ref.split('#')[0]);
  assert.deepEqual(local.filter((file) => !fs.existsSync(new URL(file, docs))), []);
});

test('every element the scripts look up is on its page', () => {
  for (const page of ['index', 'album']) {
    const html = read(`${page}.html`);
    const ids = [...read(`${page}.js`).matchAll(/\$\('([\w-]+)'\)/g)].map((m) => m[1]);
    assert.ok(ids.length);
    assert.deepEqual(ids.filter((id) => !html.includes(`id="${id}"`)), [], page);
  }
});

test('scripts and styles carry the version of their contents, so a reload brings a published change', () => {
  for (const [file, text] of stamped()) {
    assert.ok(read(file) === text, `${file}: npm run stamp`);
    assert.doesNotMatch(text, /from '\.\/(?!config\.js|vendor\/)[^'?]+'|(?:src|href)="[^"?]+\.(?:js|css)"/, file);
  }
});
