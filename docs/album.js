import real from './backend.js?v=6eae3f15';
import * as demo from './backend-demo.js?v=6eae3f15';
import { $, button, couple, make, script, tile } from './dom.js?v=6eae3f15';
import { newPhoto, randomKey, retry, sendPhoto } from './photo.js?v=6eae3f15';
import { cleanName, dateText, photoCount, ratio } from './text.js?v=6eae3f15';
import { makeViewer } from './viewer.js?v=6eae3f15';

const albumId = location.hash.slice(1);
const backend = albumId === 'primjer' ? demo : real;
const valid = backend === demo || /^[a-f0-9]{24}$/.test(albumId);
$('note').hidden = backend !== demo;
$('back').href = backend === demo ? './' : `./#${albumId}`;
addEventListener('hashchange', () => location.reload());
const src = (id, size) => backend.photoUrl(albumId, id, size);
let photos = []; // newest first, { id, guest }

// --- Opening ---

let opening = '';
function showOpening({ name, subtitle, date, cover, open }) {
  const now = JSON.stringify([name, subtitle, date, cover, open]);
  if (now === opening) return;
  opening = now;
  document.title = name;
  $('name').replaceChildren(...couple(name));
  $('subtitle').textContent = subtitle;
  $('invite').textContent = open ? 'Dodajte trenutke koje ste uhvatili i pogledajte one koje su snimili drugi.'
    : 'Pogledajte trenutke koje su uhvatili gosti.';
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

function tileOf(id) {
  if (!tiles.has(id)) {
    const el = tile(src(id, 'thumb'), () => viewer.open(id));
    el.style.aspectRatio = ratio(id);
    tiles.set(id, el);
  }
  return tiles.get(id);
}

// Each photo goes on top of the shortest column, the oldest first, so a new one never moves the others to another column.
function place(list) {
  const columns = [...$('columns').children];
  const heights = columns.map((el) => el.offsetHeight);
  const width = columns[0].clientWidth;
  for (const { id } of [...list].reverse()) {
    const at = heights.indexOf(Math.min(...heights));
    heights[at] += width / ratio(id) + 16;
    columns[at].insertBefore(tileOf(id), columns[at].querySelector('.tile'));
  }
}

function layout() {
  $('gallery').prepend($('intro'));
  $('columns').replaceChildren(...Array.from({ length: wide.matches ? 3 : 2 }, () => make('div', { className: 'column' })));
  if (wide.matches) $('columns').children[1].append($('intro')); // on a wide screen the heading sits among the photos
  place(photos);
}
layout();
wide.addEventListener('change', layout);

// The organizer's tools in the viewer.
const change = (question, work) => async (id) => {
  if (!confirm(question)) return false;
  try {
    await work(id);
  } catch (err) {
    alert(err.status ? err.message : 'Nema veze sa serverom.');
    return false;
  }
  await refresh().catch(() => {});
};
const viewer = makeViewer({
  url: src,
  saveUrl: (id, name) => backend.downloadUrl(albumId, id, name),
  tools: {
    Naslovna: change('Postaviti ovu sliku na naslovnicu albuma?', (id) => backend.setCover(albumId, id)),
    Obriši: change('Trajno obrisati ovu sliku?', (id) => backend.deletePhotos(albumId, [id])),
  },
});

async function refresh() {
  const album = valid ? await backend.getAlbum(albumId) : null;
  $('loading').hidden = true;
  $('missing').hidden = Boolean(album);
  if (!album) return false;
  showOpening(album);
  for (const part of ['story', 'gallery', 'closing']) $(part).hidden = false;
  $('back').hidden = !album.admin && backend !== demo; // guests have nowhere to go back to
  $('add').hidden = $('files').hidden = !album.open;
  $('bar').hidden = !album.open && !total && !me; // a name can still be changed after the album is closed

  photos = album.photos;
  $('headline').replaceChildren(...(photos.length || !album.open
    ? ['Trenuci koje ste ', script('uhvatili'), '.'] : ['Vaša ', script('slika'), ' može biti prva.']));
  $('count').textContent = [
    photos.length ? `${photoCount(photos.length)}.` : album.open ? 'Odaberite je iz mobitela i vidjet će je svi gosti.' : 'Još nema slika.',
    album.open ? photos.length && 'Nove stižu same, čim ih netko doda.' : 'Dodavanje slika je završeno.',
  ].filter(Boolean).join(' ');
  const wanted = new Set(photos.map((p) => p.id));
  for (const [id, el] of tiles) if (!wanted.has(id)) { el.remove(); tiles.delete(id); }
  place(photos.filter((p) => !tiles.has(p.id)));
  for (const { id, guest } of photos) tiles.get(id).firstChild.alt = ['Otvori sliku', album.guests[guest]].filter(Boolean).join(', foto ');
  viewer.update(album);
  return true;
}

async function poll() {
  let exists = true;
  try {
    if (!document.hidden || $('gallery').hidden) exists = await refresh();
  } catch {
    $('loading').textContent = 'Nema veze, pokušavam ponovno…';
  }
  if (exists) setTimeout(poll, 15000 + Math.random() * 10000); // spread out so guests don't all ask at once
}

// --- The guest: a name typed once and a secret that proves which photos came from this device ---

const STORE = 'web-album-guest';
let me = null;
try {
  // Only the visitor sees what they add to the sample album, so it asks for no name.
  me = backend === demo ? { name: '' } : JSON.parse(localStorage.getItem(STORE));
} catch {
  // the browser does not allow storage: the name is then kept only until the page is closed
}
function remember(guest) {
  me = guest;
  try {
    localStorage.setItem(STORE, JSON.stringify(me));
  } catch {
    // see above
  }
  showGuest();
}
function showGuest() {
  $('guest').hidden = !me?.name;
  $('guest-name').textContent = me?.name ?? '';
}
showGuest();

function askName() {
  $('who-title').replaceChildren(...(me ? ['Promijenite ', script('ime'), '.'] : ['Kako se ', script('zovete'), '?']));
  $('who-text').textContent = me ? 'Novo ime zamijenit će staro i na slikama koje ste već dodali.'
    : 'Ime stoji uz slike koje dodate i vide ga svi u albumu. Upisuje se samo jednom.';
  $('who-name').value = me?.name ?? '';
  $('who-error').textContent = '';
  $('who-save').textContent = me ? 'Spremi' : 'Nastavi';
  $('who').showModal();
}
$('rename').onclick = askName;
$('who-close').onclick = () => $('who').close();
$('files').addEventListener('click', (e) => {
  if (me) return;
  e.preventDefault();
  askName();
});

$('who-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = cleanName($('who-name').value);
  if (name.length < 2) {
    $('who-error').textContent = 'Upišite barem dva slova.';
    return;
  }
  if (!me) {
    remember({ secret: randomKey(32), name });
    $('who').close();
    $('files').click(); // still a part of the same tap, so the phone opens the photos
    return;
  }
  $('who-save').disabled = true;
  try {
    await backend.join(albumId, { ...me, name });
    remember({ ...me, name });
    $('who').close();
    refresh().catch(() => {});
  } catch (err) {
    $('who-error').textContent = err.status ? err.message : 'Nema veze. Pokušajte ponovno.';
  }
  $('who-save').disabled = false;
});

// --- Upload ---

const queue = [];
let failed = [];
let running = false;
let total = 0;
let sent = 0;
let joined = false;

async function send(item) {
  if (!joined) await retry(() => backend.join(albumId, me));
  joined = true;
  await sendPhoto(backend, albumId, item, me.secret);
}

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
  $('status').replaceChildren(...(ok ? [script('Hvala!'), ` Dodano: ${photoCount(ok)}.`] : []));
  if (!failed.length) return;
  $('status').append(make('p', { className: 'error', textContent: `Nije poslano: ${photoCount(failed.length)}. ${failed[0].error}` }));
  const again = failed.filter((f) => !f.permanent);
  if (again.length) $('status').append(button('Pokušaj ponovno', () => enqueue(again)));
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
      await send(item);
    } catch (err) {
      failed.push({ ...item, error: err.message, permanent: err.permanent });
      joined = false; // another try introduces this device to the album again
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

poll();
addEventListener('visibilitychange', () => { if (!document.hidden) refresh().catch(() => {}); });
