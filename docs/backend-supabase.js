// Backend for Supabase; the rules it relies on are in supabase/setup.sql.
import config from './config.js';

// Originals are not kept: the free plan has 1 GB.
export const sizes = ['thumb', 'view'];
export const loginNeedsEmail = true;

const root = config.url.replace(/\/+$/, '');
const BUCKET = 'photos-v2';
const path = (album, id, size) => `${album}/${size}/${id}.jpg`;
export const photoUrl = (album, id, size) => `${root}/storage/v1/object/public/${BUCKET}/${path(album, id, size)}`;
export const downloadUrl = (album, id, name) => `${photoUrl(album, id, 'view')}?download=${encodeURIComponent(name)}`;

function errorFrom(status, body) {
  // Storage may answer HTTP 400 with the real status in the body.
  status = Number(body.statusCode) || status;
  const code = body.error_code || body.code || body.error;
  let message = 'Greška na serveru.';
  if (code === 'invalid_credentials') message = 'Pogrešan e-mail ili lozinka.';
  else if (status === 413) message = 'Slika je prevelika.';
  return Object.assign(new Error(message), { status, code });
}

async function call(url, { method = 'POST', headers = {}, body, token } = {}) {
  // Old-style anon keys are JWTs and also belong in Authorization; new publishable keys must not go there.
  const bearer = token || (config.key.startsWith('eyJ') ? config.key : null);
  const res = await fetch(root + url, {
    method,
    headers: { apikey: config.key, ...(bearer && { Authorization: `Bearer ${bearer}` }), ...headers },
    body,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw errorFrom(res.status, data ?? {});
  return data;
}
const json = (url, body, options = {}) =>
  call(url, { ...options, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// --- Session (organizer only) ---

const SESSION = 'web-album-session';
const session = () => JSON.parse(localStorage.getItem(SESSION));
const keep = ({ access_token, refresh_token, expires_in }) =>
  localStorage.setItem(SESSION, JSON.stringify({ access_token, refresh_token, expires: Date.now() + expires_in * 1000 }));

async function adminToken() {
  const s = session();
  if (!s) throw Object.assign(new Error('Potrebna je prijava.'), { status: 401 });
  if (s.expires - Date.now() > 60_000) return s.access_token;
  try {
    keep(await json('/auth/v1/token?grant_type=refresh_token', { refresh_token: s.refresh_token }));
  } catch (err) {
    if (!(err.status < 500)) throw err;
    localStorage.removeItem(SESSION);
    throw Object.assign(new Error('Prijava je istekla.'), { status: 401 });
  }
  return session().access_token;
}

export async function login(email, password) {
  keep(await json('/auth/v1/token?grant_type=password', { email, password }));
}

// --- Album ---

const cache = new Map();

export async function getAlbum(album) {
  const ask = (after) => json('/rest/v1/rpc/v2_get_album', { p_album: album, p_after: after });
  const old = cache.get(album);
  let now = await ask(old?.last ?? null);
  if (!now) return null;
  if (old) now.photos = [...now.photos, ...old.photos];
  // A deleted or late-arriving photo makes the counts differ; then fetch the full list again.
  if (now.photos.length !== now.count) now = await ask(null);
  cache.set(album, now);
  const { name, subtitle, date, cover, photos } = now;
  return { name, subtitle, date, cover, photos, admin: Boolean(session()) };
}

export async function upload(album, id, size, blob) {
  try {
    await call(`/storage/v1/object/${BUCKET}/${path(album, id, size)}`, {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=31536000' },
      body: blob,
    });
  } catch (err) {
    if (err.status === 409) return; // an earlier attempt got through, only its reply was lost
    if (err.status === 403) err.message = 'Album je pun ili više ne postoji.';
    throw err;
  }
}

export async function deletePhoto(album, id) {
  const prefixes = ['view', 'thumb'].map((size) => path(album, id, size));
  const deleted = await json(`/storage/v1/object/${BUCKET}`, { prefixes }, { method: 'DELETE', token: await adminToken() });
  if (!deleted?.length) throw new Error('Brisanje nije uspjelo.');
}

export const listAlbums = async () => json('/rest/v1/rpc/v2_list_albums', {}, { token: await adminToken() });
// Without an id it makes a new album. Returns the album's id.
export const saveAlbum = async ({ id, name, subtitle, date }) =>
  json('/rest/v1/rpc/v2_save_album', { p_album: id ?? null, p_name: name, p_subtitle: subtitle, p_date: date || null },
    { token: await adminToken() });
export const setCover = async (album, photo) =>
  json('/rest/v1/rpc/v2_set_cover', { p_album: album, p_photo: photo }, { token: await adminToken() });

export async function downloadAll(album, name, progress) {
  const { downloadZip } = await import('./vendor/client-zip.js');
  const { photos } = await getAlbum(album);
  async function* files() {
    for (const [i, id] of photos.entries()) {
      progress(`${i + 1} / ${photos.length}`);
      const res = await fetch(photoUrl(album, id, 'view'));
      if (!res.ok) throw new Error('Preuzimanje je prekinuto. Pokušajte ponovno.');
      yield { name: `${String(photos.length - i).padStart(4, '0')}_${id.slice(0, 8)}.jpg`, input: res };
    }
  }
  const url = URL.createObjectURL(await downloadZip(files()).blob());
  Object.assign(document.createElement('a'), { href: url, download: `${name}.zip` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
