import real from './backend.js?v=21886ede';
import * as demo from './backend-demo.js?v=21886ede';
import { $, ask, button, couple, extend, fadeIn, glide, make, say, script, tile } from './dom.js?v=21886ede';
import { newPhoto, randomKey, retry, sendPhoto, useFileChooser } from './photo.js?v=21886ede';
import { makePicker } from './picker.js?v=21886ede';
import { cleanName, dateText, photoCount, ratio, signedBy } from './text.js?v=21886ede';
import { makeViewer } from './viewer.js?v=21886ede';

const albumId = location.hash.slice(1);
const backend = albumId === 'primjer' ? demo : real;
const valid = backend === demo || /^[a-f0-9]{24}$/.test(albumId);
$('note').hidden = backend !== demo;
$('back').href = backend === demo ? './' : `./#${albumId}`;
addEventListener('hashchange', () => location.reload());
const src = (id, size) => backend.photoUrl(albumId, id, size);
let album = { photos: [], guests: {} }; // photos are { id, guest }, newest first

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
  fadeIn($('cover'), cover ? src(cover, 'view') : 'img/cover.jpg');
  for (const el of document.querySelectorAll('.backdrop')) {
    fadeIn(el, cover ? src(cover, 'thumb') : 'img/cover.jpg');
    el.hidden = false;
  }
}

// --- Gallery ---

const tiles = new Map(); // the photos on the page
const wide = matchMedia('(min-width: 1000px)');
let by = ''; // whose photos they are, empty for everyone's

function tileOf(id) {
  if (!tiles.has(id)) {
    const el = tile(src(id, 'thumb'), () => viewer.open(id));
    el.style.aspectRatio = ratio(id);
    tiles.set(id, el);
  }
  return tiles.get(id);
}

// Each photo goes to the column that is the shortest at that moment, under the photos in it or on top of them.
function place(list, onTop) {
  const columns = [...$('columns').children];
  const { width } = columns[0].getBoundingClientRect();
  const gap = parseFloat(getComputedStyle(columns[0]).rowGap);
  const heights = columns.map((el) => el.offsetHeight && el.offsetHeight + gap);
  for (const { id } of list) {
    const at = heights.indexOf(Math.min(...heights));
    heights[at] += width / ratio(id) + gap;
    columns[at].insertBefore(tileOf(id), onTop ? columns[at].querySelector('.tile') : null);
  }
}

// Placed from the newest on, so no photo is above one that was added after it.
function layout() {
  const count = wide.matches ? 3 : 2;
  if ($('columns').childElementCount !== count) {
    $('gallery').prepend($('intro'));
    $('columns').replaceChildren(...Array.from({ length: count }, () => make('div', { className: 'column' })));
    if (wide.matches) $('columns').children[1].append($('intro')); // on a wide screen the heading sits among the photos
  }
  for (const el of tiles.values()) el.remove();
  place(signedBy(album, by));
}
layout();
wide.addEventListener('change', layout);

function showPhotos() {
  const list = signedBy(album, picker.value);
  const wanted = new Set(list.map((p) => p.id));
  const gone = [...tiles.keys()].filter((id) => !wanted.has(id));
  const fresh = list.filter((p) => !tiles.has(p.id));
  // Someone in the middle of the gallery must not lose their place, so there new photos only go on top.
  const among = $('columns').getBoundingClientRect().top < 0 || document.activeElement.matches('.tile');
  const same = by === picker.value;
  by = picker.value;
  if (!same || fresh.length || gone.length) {
    glide($('columns'), () => {
      for (const id of gone) {
        tiles.get(id).remove();
        tiles.delete(id);
      }
      if (same && among && tiles.size) place(fresh.reverse(), true);
      else layout();
    }, { parts: () => [...tiles.values(), $('closing')], asked: !same });
  }
  for (const { id, guest } of list) {
    tiles.get(id).firstChild.alt = ['Otvori sliku', album.guests[guest]].filter(Boolean).join(', foto by ');
  }
  viewer.update({ ...album, photos: list });
}
const picker = makePicker($('by'), showPhotos);

// The organizer's tools in the viewer.
const change = (question, yes, work) => async (id) => {
  if (!await ask(question, yes)) return false;
  try {
    await work(id);
  } catch (err) {
    await ask(err.status ? err.message : 'Nema veze sa serverom.');
    return false;
  }
  await refresh().catch(() => {});
};
const viewer = makeViewer({
  url: src,
  saveUrl: (id, name) => backend.downloadUrl(albumId, id, name),
  tileOf: (id) => tiles.get(id),
  tools: {
    Naslovna: change('Postaviti ovu sliku na naslovnicu albuma?', 'Postavi', (id) => backend.setCover(albumId, id)),
    Obriši: change('Trajno obrisati ovu sliku?', 'Obriši', (id) => backend.deletePhotos(albumId, [id])),
  },
});

async function refresh() {
  const now = valid ? await backend.getAlbum(albumId) : null;
  $('loading').hidden = true;
  $('missing').hidden = Boolean(now);
  if (!now) return false;
  album = now;
  showOpening(album);
  for (const part of ['story', 'gallery', 'closing']) $(part).hidden = false;
  $('back').hidden = !album.admin && backend !== demo; // guests have nowhere to go back to
  $('add').hidden = $('files').hidden = !album.open;
  $('bar').hidden = !album.open && !total && !me; // a name can still be changed after the album is closed

  const { photos } = album;
  say($('headline'), ...(photos.length || !album.open
    ? ['Trenuci koje ste ', script('uhvatili'), '.'] : ['Vaša ', script('slika'), ' može biti prva.']));
  say($('count'), [
    photos.length ? `${photoCount(photos.length)}.` : album.open ? 'Odaberite je iz mobitela i vidjet će je svi gosti.' : 'Još nema slika.',
    album.open ? photos.length && 'Nove stižu same, čim ih netko doda.' : 'Dodavanje slika je završeno.',
  ].filter(Boolean).join(' '));
  $('by').hidden = !photos.length;
  picker.fill(album);
  showPhotos();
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

const render = () => extend($('bar'), tell, true);
function tell() {
  $('progress').hidden = !running;
  $('progress').max = total;
  $('progress').value = sent;
  $('status').hidden = false;
  if (running) {
    $('status').textContent = `Šaljem ${Math.min(sent + 1, total)} od ${total}. Ne zatvarajte stranicu.`;
    return;
  }
  const ok = total - failed.length;
  $('status').replaceChildren(...(ok ? [make('span', {}, script('Hvala!'), ` Dodano: ${photoCount(ok)}.`)] : []));
  if (!failed.length) return;
  const why = [...new Set(failed.map((f) => f.error))].join(' ');
  $('status').append(make('p', { className: 'error', textContent: `Nije poslano: ${photoCount(failed.length)}. ${why}` }));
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
      if (err.unread) useFileChooser($('files'));
      joined = false; // another try introduces this device to the album again
    }
    sent++;
    render();
  }
  running = false;
  lock?.release().catch(() => {});
  render();
  picker.reset(); // what has just been added must be in sight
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
