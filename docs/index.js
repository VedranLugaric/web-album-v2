import backend from './backend.js?v=21886ede';
import { drawCard, drawQr } from './card.js?v=21886ede';
import { $, animate, ask, button, couple, extend, fadeIn, glide, leave, make, openDialog, say, tile } from './dom.js?v=21886ede';
import { newPhoto, sendPhoto, useFileChooser } from './photo.js?v=21886ede';
import { makePicker } from './picker.js?v=21886ede';
import { dateText, fileSize, guestCount, photoCount, signatures, signedBy } from './text.js?v=21886ede';
import { makeViewer } from './viewer.js?v=21886ede';

const wide = matchMedia('(min-width: 1000px)'); // the list and the opened album are then side by side
let albums = []; // newest first
let folder = null; // the opened one, with its photos and guests

const explain = (err) => (err.status ? err.message : 'Nema veze sa serverom.');
function report(err) {
  if ([401, 403].includes(err.status)) showLobby(); // signed out in the meantime
  $('problem').textContent = explain(err);
}
// Runs the organizer's action and shows what went wrong.
async function run(el, work) {
  $('problem').textContent = '';
  el.disabled = true;
  try {
    await work();
  } catch (err) {
    report(err);
  }
  free(el);
}
function free(el) {
  el.disabled = false;
  if (document.activeElement === document.body) el.focus({ preventScroll: true }); // it was lost while the button was off
}
const onClick = (id, work) => { $(id).onclick = () => run($(id), work); };

// --- Sign-in ---

function showLobby() {
  $('loading').hidden = $('desk').hidden = true;
  $('lobby').hidden = false;
  $('albums').replaceChildren();
  folder = null;
}
$('email-field').hidden = !backend.loginNeedsEmail;
$('email').required = backend.loginNeedsEmail;

let secondStep = false;
function askCode(yes) {
  secondStep = yes;
  $('first-step').hidden = yes;
  $('second-step').hidden = !yes;
  $('password').required = !yes;
  $('code').required = yes;
  if (yes) $('code').focus();
}
$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').textContent = $('problem').textContent = '';
  try {
    if (secondStep) await backend.confirmLogin($('code').value);
    else if (!await backend.login($('email').value, $('password').value)) return askCode(true);
    await load();
  } catch (err) {
    $('login-error').textContent = explain(err);
    $('code').value = '';
  }
});
onClick('logout', async () => {
  await backend.logout();
  location.replace('./'); // starts clean, nothing of the albums stays in memory
});

// --- List of albums ---

// Only what is new or removed touches the page, so a refresh does not disturb what is being looked at.
function put(box, next, asked) {
  if (box.childElementCount === next.length && next.every((el, i) => box.children[i] === el)) return;
  const wanted = new Set(next);
  glide(box, () => {
    for (const el of [...box.children]) if (!wanted.has(el)) el.remove();
    next.forEach((el, i) => { if (box.children[i] !== el) box.insertBefore(el, box.children[i] ?? null); });
  }, { asked });
}

const cover = (album, size) => (album.cover ? backend.photoUrl(album.id, album.cover, size) : 'img/cover.jpg');

const rows = new Map();
function row(album) {
  const { id } = album;
  if (!rows.has(id)) {
    rows.set(id, make('a', { className: 'wedding', href: `#${id}` }, make('img', { alt: '', loading: 'lazy' }),
      make('span', { className: 'names' }), make('span', { className: 'soft' }), make('span', { className: 'soft' })));
  }
  const el = rows.get(id);
  const [img, name, date, count] = el.children;
  fadeIn(img, cover(album, 'thumb'));
  name.textContent = album.name;
  date.textContent = dateText(album.date);
  count.textContent = album.count ? photoCount(album.count) : 'Još nema slika';
  if (id === folder?.id) el.setAttribute('aria-current', 'page');
  else el.removeAttribute('aria-current');
  return el;
}
const none = make('p', { className: 'soft', textContent: 'Još nema albuma. Prvi možete napraviti odmah.' });
const renderList = () => put($('albums'), albums.length ? albums.map(row) : [none], true);

async function load() {
  const { used, limit, albums: list, main } = await backend.listAlbums();
  albums = list;
  if (!$('lobby').hidden) {
    leave($('lobby'));
    $('login').reset();
    askCode(false);
  } else if ($('desk').hidden) animate($('desk'), { opacity: [0, 1] }, 600);
  $('loading').hidden = $('lobby').hidden = true;
  $('desk').hidden = false;
  $('admins').hidden = !main;
  $('used').textContent = `Zauzeto ${fileSize(used)} od ${fileSize(limit)}.`;
  Object.assign($('used-bar'), { max: limit, value: used });
  await openFolder();
}

// --- The opened album ---

const chosen = new Set();
const cells = new Map();
const src = (id, size) => backend.photoUrl(folder.id, id, size);
const visible = () => signedBy(folder, picker.value);

async function openFolder() {
  const id = location.hash.slice(1);
  const found = albums.find((a) => a.id === id);
  if (id && !found) history.replaceState(history.state, '', './'); // it has been deleted
  const album = found ?? (wide.matches ? albums[0] : null);
  const other = album?.id !== folder?.id;
  if (other && $('albums').childElementCount) leave(folder ? $('folder') : $('side')); // not when the page has just been opened
  $('desk').classList.toggle('opened', Boolean(album));
  $('folder').hidden = !album;
  if (other) {
    chosen.clear();
    cells.clear();
    picker.reset();
    $('contact').replaceChildren();
    scrollTo(0, 0);
    animate(album ? $('folder') : $('side'), { opacity: [0, 1] }, 600);
  }
  const { photos = [], guests = null } = album && album.id === folder?.id ? folder : {}; // no guests: not loaded yet
  folder = album ? { ...album, photos, guests } : null;
  renderList();
  if (!album) return;
  renderFolder();
  await refresh();
}
const reopen = () => { if (!$('desk').hidden) openFolder().catch(report); };
addEventListener('hashchange', reopen);
wide.addEventListener('change', reopen);

async function refresh() {
  const { id } = folder;
  const album = await backend.getAlbum(id);
  if (folder?.id !== id) return; // another one has been opened in the meantime
  if (!album) return load();
  if (!album.admin) return showLobby();
  folder = { ...folder, ...album };
  const listed = albums.find((a) => a.id === id);
  if (listed.count !== folder.photos.length) {
    listed.count = folder.photos.length;
    renderList();
  }
  renderFolder();
}
setInterval(() => {
  if (folder && !document.hidden && !document.querySelector('dialog[open]')) refresh().catch(() => {});
}, 20_000);

function renderFolder() {
  const { id, name, subtitle, date, open, photos, guests } = folder;
  $('folder-date').textContent = dateText(date);
  $('folder-name').replaceChildren(...couple(name));
  $('folder-subtitle').textContent = subtitle;
  fadeIn($('folder-cover'), cover(folder, 'view'));
  $('open').href = `album.html#${id}`;
  $('save-all').hidden = !(guests ? photos.length : folder.count);
  $('tools').hidden = !photos.length;
  if (!guests) return $('folder-count').replaceChildren('\u00a0'); // keeps the line until they are known
  say($('folder-count'), [
    photos.length ? `${photoCount(photos.length)}, ${guestCount(signatures(folder).size)}.` : 'Još nema slika.',
    open ? !photos.length && 'Gosti ih dodaju čim skeniraju QR kod.' : 'Dodavanje slika je zatvoreno.',
  ].filter(Boolean).join(' '));

  const known = new Set(photos.map((p) => p.id));
  for (const id of chosen) if (!known.has(id)) chosen.delete(id);
  picker.fill(folder);
  renderPhotos();
}

function cell({ id, guest }) {
  if (!cells.has(id)) {
    const box = make('input', { type: 'checkbox', onchange: () => { chosen[box.checked ? 'add' : 'delete'](id); renderTools(); } });
    cells.set(id, make('figure', { className: 'frame' }, tile(src(id, 'thumb'), () => viewer.open(id)),
      make('label', { className: 'mark' }, box), make('figcaption')));
  }
  const el = cells.get(id);
  const [picture, mark, caption] = el.children;
  const name = folder.guests[guest];
  if (caption.title !== name) {
    caption.title = name;
    caption.replaceChildren(make('span', { textContent: 'Foto by' }), ' ', make('span', { textContent: name }));
    picture.firstChild.alt = `Otvori sliku, foto by ${name}`;
    mark.firstChild.setAttribute('aria-label', `Odaberi sliku, foto by ${name}`);
  }
  return el;
}

function renderPhotos(asked) {
  const shown = visible();
  put($('contact'), shown.map(cell), asked);
  viewer.update({ photos: shown, guests: folder.guests, admin: true });
  renderTools();
}

function renderTools() {
  const shown = visible();
  for (const { id } of shown) cells.get(id).children[1].firstChild.checked = chosen.has(id);
  if ($('chosen').hidden === chosen.size > 0) { // on a phone the buttons take a line of their own
    const change = () => { $('chosen').hidden = !chosen.size; };
    glide($('contact'), () => extend($('tools'), change), { parts: () => [$('contact')] });
  }
  $('chosen-count').textContent = chosen.size ? `Odabrano: ${photoCount(chosen.size)}` : 'Odaberi sve';
  $('cover-chosen').disabled = chosen.size !== 1;
  $('all').checked = chosen.size > 0 && chosen.size === shown.length;
  $('all').indeterminate = chosen.size > 0 && chosen.size < shown.length;
}
const picker = makePicker($('by'), () => { chosen.clear(); renderPhotos(true); }); // never act on photos that are not in sight
$('all').onchange = () => {
  chosen.clear();
  if ($('all').checked) for (const { id } of visible()) chosen.add(id);
  renderTools();
};

async function remove(ids) {
  if (!await ask(`Trajno obrisati odabrano (${photoCount(ids.length)})?\nTo se ne može vratiti.`, 'Obriši')) return false;
  await backend.deletePhotos(folder.id, ids);
  await load();
}
async function useAsCover(id) {
  await backend.setCover(folder.id, id);
  await load();
}
const fromViewer = (work) => async (id) => {
  try {
    return await work(id);
  } catch (err) {
    report(err);
  }
};
const viewer = makeViewer({
  url: src,
  saveUrl: (id, name) => backend.downloadUrl(folder.id, id, name),
  tileOf: (id) => cells.get(id)?.firstChild,
  tools: { Naslovna: fromViewer(useAsCover), Obriši: fromViewer((id) => remove([id])) },
});
onClick('remove-chosen', () => remove([...chosen]));
onClick('cover-chosen', async () => {
  await useAsCover([...chosen][0]);
  chosen.clear();
  renderTools();
});

const saving = (id, pick) => onClick(id, async () => {
  if (!folder.guests) return; // not loaded yet
  const label = $(id).textContent;
  try {
    await backend.download(folder.id, folder.name, pick(), (text) => { $(id).textContent = `Preuzimam ${text}`; });
  } finally {
    $(id).textContent = label;
  }
});
saving('save-all', () => ({ ...folder, all: true }));
saving('save-chosen', () => ({ ...folder, photos: folder.photos.filter((p) => chosen.has(p.id)) }));

// --- Table card ---

function qrCanvas(text, canvas = make('canvas'), size = 1200) {
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000';
  const margin = Math.round(size * 0.11); // the white margin is part of the code
  drawQr(ctx, text, margin, margin, size - 2 * margin);
  return canvas;
}

function download(canvas, filename) {
  canvas.toBlob((blob) => {
    const url = URL.createObjectURL(blob);
    make('a', { href: url, download: filename }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });
}

$('show-card').onclick = () => {
  const { name, date, url = $('open').href } = folder;
  drawCard($('card-preview'), { name, date, url, scale: 0.5 });
  $('card-preview').setAttribute('aria-label', `Kartica za stol, ${name}`);
  Object.assign($('card-link'), { href: url, textContent: url });
  $('card-print').onclick = async () => download(await drawCard(make('canvas'), { name, date, url }), `Kartica ${name}.png`);
  $('card-qr').onclick = () => download(qrCanvas(url), `QR ${name}.png`);
  openDialog($('card'));
};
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
  $('guests-add').checked = album.open ?? true;
  $('editor-error').textContent = '';
  $('remove-album').hidden = !album.id;
  openDialog($('editor'));
}
$('new').onclick = () => edit({});
$('edit').onclick = () => edit(folder);
$('editor-close').onclick = () => $('editor').close();
$('photo').onchange = () => { $('photo-name').textContent = $('photo').files[0]?.name ?? 'Odaberi fotografiju'; };

$('details').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('save').disabled = true;
  $('save').textContent = 'Spremam…';
  $('editor-error').textContent = '';
  try {
    const id = await backend.saveAlbum({
      id: editing.id, name: $('names').value, date: $('date').value, subtitle: $('subtitle').value, open: $('guests-add').checked,
    });
    const added = !editing.id;
    editing = { ...editing, id }; // if the photo fails, trying again must not make a second album
    const [file] = $('photo').files;
    if (file) await backend.setCover(id, await sendPhoto(backend, id, newPhoto(file)));
    $('editor').close();
    if (added) history.replaceState(null, '', `#${id}`); // in place of the dialog
    await load();
  } catch (err) {
    if (err.unread) useFileChooser($('photo'));
    $('editor-error').textContent = explain(err);
  }
  $('save').disabled = false;
  $('save').textContent = 'Spremi';
});

$('remove-album').onclick = async () => {
  const { id, name } = editing;
  const count = albums.find((a) => a.id === id)?.count ?? 0;
  if (!await ask(`Trajno obrisati album „${name}” i sve u njemu (${photoCount(count)})?\nTo se ne može vratiti.`, 'Obriši')) return;
  $('remove-album').disabled = true;
  try {
    await backend.deleteAlbum(id);
    $('editor').close();
    await load();
  } catch (err) {
    $('editor-error').textContent = explain(err);
  }
  $('remove-album').disabled = false;
};

// --- Two-step sign-in: the password and a code from an app on the phone ---

$('security').hidden = !backend.twoStep;
let factor = null; // the one switched on
let started = null; // the one being set up

async function showTwoStep() {
  factor = await backend.twoStep.current();
  started = factor ? null : await backend.twoStep.start();
  $('two-step-setup').hidden = Boolean(factor);
  $('two-step-code').required = !factor;
  $('two-step-code').value = $('two-step-error').textContent = '';
  $('two-step-save').textContent = factor ? 'Isključi' : 'Uključi';
  $('two-step-text').textContent = factor
    ? 'Uključena je. Uz lozinku se pri prijavi upisuje i kod iz aplikacije na mobitelu.'
    : 'Sama lozinka tada nije dovoljna za prijavu. Aplikacijom za kodove, kao što je Google Authenticator, skenirajte ovaj kod.';
  if (!started) return;
  qrCanvas(started.uri, $('two-step-qr'), 600);
  $('two-step-key').textContent = started.secret;
}
onClick('security', async () => {
  await showTwoStep();
  openDialog($('two-step'));
});
$('two-step-close').onclick = () => $('two-step').close();
$('two-step').addEventListener('close', () => {
  if (started) backend.twoStep.stop(started.id).catch(() => {}); // an unfinished one is of no use later
  started = null;
});
const renew = (form) => { for (const el of form.children) animate(el, { opacity: [0, 1] }, 600); }; // it now says something else
$('two-step-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (factor && !await ask('Isključiti prijavu u dva koraka?\nZa prijavu će tada biti dovoljna lozinka.', 'Isključi')) return;
  $('two-step-save').disabled = true;
  $('two-step-error').textContent = '';
  try {
    if (factor) await backend.twoStep.stop(factor);
    else await backend.twoStep.finish(started.id, $('two-step-code').value);
    started = null;
    if (factor) $('two-step').close();
    else await showTwoStep().then(() => renew(e.target));
  } catch (err) {
    $('two-step-error').textContent = explain(err);
  }
  $('two-step-save').disabled = false;
});

// --- Own password and the other organizers ---

// These forms ask for the organizer's own password again, and for the code from the phone when the sign-in needs it.
async function prepare(form) {
  const { email, factor } = await backend.account();
  const { user, code } = form.elements;
  form.reset();
  form.querySelector('.error').textContent = '';
  user.value = email;
  code.required = Boolean(factor);
  code.hidden = code.labels[0].hidden = !factor;
}
const proof = ({ elements: { user, own, code } }) => ({ email: user.value, password: own.value, code: code.value });

function onSubmit(form, work) {
  const [error, submit] = [form.querySelector('.error'), form.querySelector('.primary')];
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    submit.disabled = true;
    error.textContent = '';
    try {
      await work();
      renew(form);
    } catch (err) {
      error.textContent = explain(err);
    }
    submit.disabled = false;
  });
}

$('new-password').hidden = !backend.changePassword;
onClick('new-password', async () => {
  await prepare($('password-form'));
  $('password-fields').hidden = false;
  $('password-done').textContent = '';
  openDialog($('password-dialog'));
});
$('password-close').onclick = () => $('password-dialog').close();
$('password-again').oninput = $('password-next').oninput = () => $('password-again')
  .setCustomValidity($('password-again').value === $('password-next').value ? '' : 'Nije jednaka novoj lozinci.');
onSubmit($('password-form'), async () => {
  await backend.changePassword(proof($('password-form')), $('password-next').value);
  $('password-form').reset();
  $('password-fields').hidden = true;
  $('password-done').textContent = 'Lozinka je promijenjena. Na ostalim uređajima prijavite se ponovno.';
  $('password-close').focus();
});

const SIGNS = 'abcdefghijkmnpqrstuvwxyz23456789'; // 32 of them, without those that are easily misread
const newPassword = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => SIGNS[n % 32]).join('').replace(/.{4}(?!$)/g, '$&-');

function adminTool(label, email, work) {
  const el = button(label, async () => {
    el.disabled = true;
    $('admins-error').textContent = '';
    await work(email).catch((err) => { $('admins-error').textContent = explain(err); });
    free(el);
  });
  el.setAttribute('aria-label', `${label}, ${email}`);
  return el;
}
async function showAdmins() {
  const list = await backend.admins.list();
  $('admins-list').replaceChildren(...list.map(({ email, main }) => make('li', {}, make('span', { textContent: email }),
    ...(main ? [make('span', { className: 'soft', textContent: 'Vi' })]
      : [adminTool('Predaj ulogu', email, offerRole), adminTool('Ukloni', email, removeAdmin)]))));
}
async function removeAdmin(email) {
  if (!await ask(`Ukloniti administratora ${email}?\nOdmah gubi pristup, a albumi i slike ostaju.`, 'Ukloni')) return;
  $('admins-done').textContent = '';
  await backend.admins.remove(email);
  await showAdmins();
}

let heir = ''; // who is about to become the main organizer
async function offerRole(email) {
  await prepare($('role-form'));
  heir = email;
  $('role-fields').hidden = false;
  $('role-text').textContent = `Nakon predaje glavni administrator je ${email} i samo ta osoba dodaje i uklanja druge, pa i vas. `
    + 'Vi ostajete administrator, a ulogu vam može vratiti samo ona.';
  openDialog($('role-dialog'));
}
$('role-close').onclick = () => $('role-dialog').close();
onSubmit($('role-form'), async () => {
  await backend.admins.handOver(proof($('role-form')), heir);
  $('role-form').reset();
  $('role-fields').hidden = true;
  $('role-text').textContent = `Uloga je predana. Glavni administrator sada je ${heir}, a vi ste i dalje administrator.`;
  $('role-close').focus();
  $('admins-dialog').close(); // the list under this one is no longer theirs
  await load();
});

async function prepareAdmin() {
  await prepare($('admins-form'));
  $('admins-password').value = newPassword();
}
onClick('admins', async () => {
  await Promise.all([showAdmins(), prepareAdmin()]);
  $('admins-done').textContent = '';
  openDialog($('admins-dialog'));
});
$('admins-close').onclick = () => $('admins-dialog').close();
onSubmit($('admins-form'), async () => {
  const [email, password] = [$('admins-email').value, $('admins-password').value];
  $('admins-done').textContent = '';
  await backend.admins.add(proof($('admins-form')), email, password);
  $('admins-done').replaceChildren(`${email} se prijavljuje lozinkom `, make('span', { className: 'key', textContent: password }),
    '. Prenesite je sada, poslije se više ne vidi.');
  await Promise.all([showAdmins(), prepareAdmin()]);
});

load().catch((err) => {
  showLobby();
  if (err.status !== 401) $('login-error').textContent = explain(err);
});
