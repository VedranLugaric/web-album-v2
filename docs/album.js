import real from './backend.js';
import * as demo from './backend-demo.js';
import { newPhoto, sendPhoto } from './photo.js';
import { dateText, plural, ratio, splitNames } from './text.js';

const $ = (id) => document.getElementById(id);
const albumId = location.hash.slice(1);
const backend = albumId === 'primjer' ? demo : real;
$('note').hidden = backend !== demo;
addEventListener('hashchange', () => location.reload());
const src = (id, size) => backend.photoUrl(albumId, id, size);
const script = (text) => Object.assign(document.createElement('em'), { textContent: text });
let photos = []; // newest first
let current = null;

// --- Opening ---

let opening = '';
function showOpening({ name, subtitle, date, cover }) {
  const now = JSON.stringify([name, subtitle, date, cover]);
  if (now === opening) return;
  opening = now;
  document.title = name;
  const [first, link, second] = splitNames(name);
  $('name').replaceChildren(first, ...(second ? [' ', script(link), ` ${second}`] : []));
  $('subtitle').textContent = subtitle;
  $('date').textContent = dateText(date);
  $('signature').textContent = [name, dateText(date)].filter(Boolean).join(', ');
  $('cover').src = cover ? src(cover, 'view') : 'img/cover.jpg';
  for (const el of document.querySelectorAll('.backdrop')) {
    el.src = cover ? src(cover, 'thumb') : 'img/cover.jpg';
    el.hidden = false;
  }
}

// --- Gallery ---

const tiles = new Map();
const wide = matchMedia('(min-width: 1000px)');

function tile(id) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'tile';
  el.dataset.id = id;
  el.style.aspectRatio = ratio(id);
  const img = new Image();
  img.loading = 'lazy';
  img.decoding = 'async';
  img.alt = 'Otvori sliku';
  img.onload = () => img.classList.add('loaded');
  img.src = src(id, 'thumb');
  el.append(img);
  return el;
}

// Each photo goes on top of the shortest column, the oldest first, so a new one never moves the others to another column.
function place(ids) {
  const columns = [...$('columns').children];
  const heights = columns.map((el) => el.offsetHeight);
  const width = columns[0].clientWidth;
  for (const id of [...ids].reverse()) {
    const at = heights.indexOf(Math.min(...heights));
    heights[at] += width / ratio(id) + 16;
    if (!tiles.has(id)) tiles.set(id, tile(id));
    columns[at].insertBefore(tiles.get(id), columns[at].querySelector('.tile'));
  }
}

function layout() {
  $('gallery').prepend($('intro'));
  $('columns').replaceChildren(...Array.from({ length: wide.matches ? 3 : 2 }, () =>
    Object.assign(document.createElement('div'), { className: 'column' })));
  if (wide.matches) $('columns').children[1].append($('intro')); // on a wide screen the heading sits among the photos
  place(photos);
}
layout();
wide.addEventListener('change', layout);

async function refresh() {
  const album = await backend.getAlbum(albumId);
  $('loading').hidden = true;
  $('missing').hidden = Boolean(album);
  if (!album) return false;
  showOpening(album);
  for (const part of ['story', 'gallery', 'closing', 'bar']) $(part).hidden = false;
  $('remove').hidden = $('set-cover').hidden = !album.admin;

  // A single photo that is also the cover is the couple's own; no guest has added any yet.
  photos = album.photos.length === 1 && album.photos[0] === album.cover ? [] : album.photos;
  $('headline').replaceChildren(...(photos.length
    ? ['Trenuci koje ste ', script('uhvatili'), '.'] : ['Vaša ', script('slika'), ' može biti prva.']));
  $('count').textContent = photos.length
    ? `${plural(photos.length)}. Nove stižu same, čim ih netko doda.` : 'Odaberite je iz mobitela i vidjet će je svi gosti.';
  const wanted = new Set(photos);
  for (const [id, el] of tiles) if (!wanted.has(id)) { el.remove(); tiles.delete(id); }
  place(photos.filter((id) => !tiles.has(id)));
  return true;
}

async function poll() {
  let exists = true;
  try {
    if (!document.hidden || $('bar').hidden) exists = await refresh();
  } catch {
    $('loading').textContent = 'Nema veze, pokušavam ponovno…';
  }
  if (exists) setTimeout(poll, 15000 + Math.random() * 10000); // spread out so guests don't all ask at once
}
poll();
addEventListener('visibilitychange', () => { if (!document.hidden) refresh().catch(() => {}); });

// --- Viewer ---

function show(id) {
  current = id;
  const i = photos.indexOf(id);
  const [w, h] = id.split('_')[1].split('x');
  $('photo').style.setProperty('--w', w);
  $('photo').style.setProperty('--h', h);
  $('photo').style.backgroundImage = `url("${src(id, 'thumb')}")`; // already loaded, stands in for the large one
  $('photo').src = src(id, 'view');
  $('photo').alt = `Slika ${i + 1} od ${photos.length}`;
  $('ambient').src = src(id, 'thumb');
  $('position').textContent = `${i + 1} / ${photos.length}`;
  $('save').download = `vjencanje-${id.slice(0, 8)}.jpg`;
  $('save').href = backend.downloadUrl(albumId, id, $('save').download);
  $('prev').disabled = i <= 0;
  $('next').disabled = i === photos.length - 1;
}
function step(by) {
  const id = photos[photos.indexOf(current) + by];
  if (id) show(id);
}
$('columns').addEventListener('click', (e) => {
  const el = e.target.closest('.tile');
  if (!el) return;
  show(el.dataset.id);
  $('viewer').showModal();
  history.pushState({ viewer: true }, ''); // so the phone's Back button closes the photo, not the album
});
const close = () => history.back();
addEventListener('popstate', () => {
  $('viewer').close();
  $('photo').removeAttribute('src');
});
$('viewer').addEventListener('cancel', (e) => { e.preventDefault(); close(); });
$('close').onclick = close;
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
$('viewer').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') step(-1);
  if (e.key === 'ArrowRight') step(1);
});
let touch = null;
$('stage').addEventListener('touchstart', (e) => {
  touch = e.touches.length === 1 && (window.visualViewport?.scale ?? 1) === 1 ? e.touches[0] : null;
}, { passive: true });
$('stage').addEventListener('touchend', (e) => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch.clientX;
  const dy = e.changedTouches[0].clientY - touch.clientY;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
  touch = null;
});

// Organizer only.
async function change(action) {
  try {
    await action();
  } catch {
    return alert('Nije uspjelo. Prijavite se ponovno na stranici organizatora.');
  }
  close();
  await refresh();
}
$('remove').onclick = () => confirm('Trajno obrisati ovu sliku?') && change(() => backend.deletePhoto(albumId, current));
$('set-cover').onclick = () => confirm('Postaviti ovu sliku na naslovnicu albuma?') && change(() => backend.setCover(albumId, current));

// --- Upload ---

const queue = [];
let failed = [];
let running = false;
let total = 0;
let sent = 0;

function render() {
  $('progress').hidden = !running;
  $('progress').max = total;
  $('progress').value = sent;
  $('status').hidden = false;
  if (running) {
    $('status').textContent = `Šaljem ${Math.min(sent + 1, total)} od ${total}. Ne zatvarajte stranicu.`;
    return;
  }
  const ok = total - failed.length;
  $('status').replaceChildren(...(ok ? [script('Hvala!'), ` Dodano: ${plural(ok)}.`] : []));
  if (!failed.length) return;
  const line = document.createElement('p');
  line.className = 'error';
  line.textContent = `Nije poslano: ${plural(failed.length)}. ${failed[0].error}`;
  $('status').append(line);
  if (failed.some((f) => !f.permanent)) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Pokušaj ponovno';
    retry.onclick = () => enqueue(failed.filter((f) => !f.permanent));
    $('status').append(retry);
  }
}

async function enqueue(items) {
  queue.push(...items);
  if (running) {
    total += items.length;
    return render();
  }
  running = true;
  total = items.length;
  sent = 0;
  failed = [];
  render();
  const lock = await navigator.wakeLock?.request('screen').catch(() => null);
  while (queue.length) {
    const item = queue.shift();
    try {
      await sendPhoto(backend, albumId, item);
    } catch (err) {
      failed.push({ ...item, error: err.message, permanent: err.permanent });
    }
    sent++;
    render();
  }
  running = false;
  lock?.release().catch(() => {});
  render();
  refresh().catch(() => {});
}

$('files').addEventListener('change', (e) => {
  const items = [...e.target.files].map(newPhoto);
  e.target.value = '';
  if (items.length) enqueue(items);
});
addEventListener('beforeunload', (e) => { if (running) e.preventDefault(); });
