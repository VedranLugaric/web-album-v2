import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import * as demo from '../docs/backend-demo.js';
import { dateText, plural, ratio, splitNames } from '../docs/text.js';

const docs = new URL('../docs/', import.meta.url);
const read = (file) => fs.readFileSync(new URL(file, docs), 'utf8');

test('photo counts, names, dates and shapes', () => {
  assert.deepEqual([1, 2, 5, 11, 12, 21, 23, 112].map(plural),
    ['1 slika', '2 slike', '5 slika', '11 slika', '12 slika', '21 slika', '23 slike', '112 slika']);
  assert.deepEqual(splitNames('Ana i Marko'), ['Ana', 'i', 'Marko']);
  assert.deepEqual(splitNames(' Ivana & Ivan Horvat '), ['Ivana', '&', 'Ivan Horvat']);
  assert.deepEqual(splitNames('Vjenčanje Horvat'), ['Vjenčanje Horvat']);
  assert.equal(dateText('2026-09-12'), '12. rujna 2026.');
  assert.equal(dateText(null), '');
  assert.deepEqual(['a_1200x800', 'a_100x900', 'a_900x100', 'a_0x0'].map(ratio), [1.5, 0.5, 2, 1]);
});

test('every file the pages refer to exists', async () => {
  const refs = ['index.html', 'album.html', 'style.css'].flatMap((page) =>
    [...read(page).matchAll(/(?:src|srcset|href)="([^"]+)"|url\(([^)"]+)\)/g)].map((m) => m[1] ?? m[2]));
  let album;
  for (let i = 0; i < 12; i++) album = await demo.getAlbum();
  for (const id of album.photos) refs.push(demo.photoUrl('primjer', id, 'thumb'), demo.photoUrl('primjer', id, 'view'));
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
