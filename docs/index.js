import backend from './backend.js';
import { drawCard, drawQr } from './card.js';
import { newPhoto, sendPhoto } from './photo.js';
import { dateText, plural } from './text.js';

const $ = (id) => document.getElementById(id);
const make = (tag, props, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
};
const button = (textContent, onclick) => make('button', { type: 'button', textContent, onclick });
const explain = (err) => (err.status ? err.message : 'Nema veze sa serverom.');

// --- Table card ---

function qrCanvas(text) {
  const canvas = make('canvas', { width: 1200, height: 1200 });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, 1200, 1200);
  ctx.fillStyle = '#000';
  drawQr(ctx, text, 130, 130, 940); // the white margin is part of the code
  return canvas;
}

function download(canvas, filename) {
  canvas.toBlob((blob) => {
    const url = URL.createObjectURL(blob);
    make('a', { href: url, download: filename }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });
}

function showCard({ id, name, date, url = new URL(`album.html#${id}`, location.href).href }) {
  drawCard($('card-preview'), { name, date, url, scale: 0.5 });
  $('card-preview').setAttribute('aria-label', `Kartica za stol, ${name}`);
  Object.assign($('card-link'), { href: url, textContent: url });
  $('card-print').onclick = async () => download(await drawCard(make('canvas'), { name, date, url }), `Kartica ${name}.png`);
  $('card-qr').onclick = () => download(qrCanvas(url), `QR ${name}.png`);
  $('card').showModal();
}
$('card-close').onclick = () => $('card').close();

// --- New album and changes to an existing one ---

let editing = null;
function edit(album) {
  editing = album;
  $('editor-title').textContent = album.id ? 'Uredi album' : 'Novi album';
  $('names').value = album.name ?? '';
  $('date').value = album.date ?? '';
  $('subtitle').value = album.subtitle ?? '';
  $('photo').value = '';
  $('photo-name').textContent = album.cover ? 'Zamijeni fotografiju' : 'Odaberi fotografiju';
  $('editor-error').textContent = '';
  $('editor').showModal();
}
$('new').onclick = () => edit({});
$('editor-close').onclick = () => $('editor').close();
$('photo').onchange = () => { $('photo-name').textContent = $('photo').files[0]?.name ?? 'Odaberi fotografiju'; };

$('details').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('save').disabled = true;
  $('save').textContent = 'Spremam…';
  $('editor-error').textContent = '';
  try {
    const id = await backend.saveAlbum({
      id: editing.id, name: $('names').value, date: $('date').value, subtitle: $('subtitle').value,
    });
    editing = { ...editing, id }; // if the photo fails, trying again must not make a second album
    const [file] = $('photo').files;
    if (file) await backend.setCover(id, await sendPhoto(backend, id, newPhoto(file)));
    $('editor').close();
    await load();
  } catch (err) {
    $('editor-error').textContent = explain(err);
  }
  $('save').disabled = false;
  $('save').textContent = 'Spremi';
});

// --- Albums ---

function wedding(album) {
  const { id, name, subtitle, date, cover, count } = album;
  const page = `album.html#${id}`;
  const photo = make('img', { alt: '', loading: 'lazy', src: cover ? backend.photoUrl(id, cover, 'view') : 'img/cover.jpg' });
  const actions = make('div', { className: 'actions' }, button('Kartica i QR kod', () => showCard(album)));
  if (count) {
    const label = 'Preuzmi slike';
    const all = button(label, async () => {
      all.disabled = true;
      $('error').textContent = '';
      try {
        await backend.downloadAll(id, name, (text) => (all.textContent = `Preuzimam ${text}`));
      } catch (err) {
        $('error').textContent = explain(err);
        scrollTo(0, 0);
      }
      all.disabled = false;
      all.textContent = label;
    });
    actions.append(all);
  }
  actions.append(button('Uredi', () => edit(album)));
  return make('article', { className: 'wedding' },
    make('a', { className: 'photo', href: page, tabIndex: -1, ariaHidden: 'true' }, photo),
    make('p', { className: 'meta' },
      make('span', { textContent: dateText(date, 'short') || 'Vjenčanje' }),
      make('span', { textContent: count ? plural(count) : 'Još nema slika' })),
    make('h2', { textContent: name }),
    ...(subtitle ? [make('p', { textContent: subtitle })] : []),
    make('a', { className: 'button underlined', href: page, textContent: 'Otvori album' }),
    actions);
}

async function load() {
  try {
    const albums = await backend.listAlbums();
    $('login').hidden = true;
    $('new').hidden = $('weddings').hidden = false;
    $('welcome').textContent = 'Svako vjenčanje ima svoj album i svoj QR kod za goste.';
    $('weddings').replaceChildren(...(albums.length ? albums.map(wedding)
      : [make('p', { className: 'nothing', textContent: 'Još nema albuma. Prvi možete napraviti odmah.' })]));
  } catch (err) {
    if (err.status === 401) $('login').hidden = false;
    else $('error').textContent = explain(err);
  }
}

$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('error').textContent = '';
  try {
    await backend.login($('email').value, $('password').value);
    e.target.reset();
    await load();
  } catch (err) {
    $('error').textContent = explain(err);
  }
});
$('email-field').hidden = !backend.loginNeedsEmail;
$('email').required = backend.loginNeedsEmail;
load();
