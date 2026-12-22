// Backend for our own server (server.js). Same functions as backend-supabase.js.
import { saveZip } from './zip.js?v=bb4996f8';

export const sizes = ['thumb', 'view', 'original'];
export const loginNeedsEmail = false;

const api = (album) => `/api/albums/${album}`;
export const photoUrl = (album, id, size) => `${api(album)}/photos/${id}/${size}`;
export const downloadUrl = (album, id) => photoUrl(album, id, 'view');

async function call(url, options) {
  const res = await fetch(url, options);
  const isJson = res.headers.get('content-type')?.includes('json');
  if (res.ok) return isJson ? res.json() : null;
  const { error } = await res.json().catch(() => ({}));
  throw Object.assign(new Error(error || 'Greška na serveru.'), { status: res.status });
}
const json = (url, body, method = 'POST') =>
  call(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// --- Guests ---

export async function getAlbum(album) {
  try {
    return await call(api(album));
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}
export const join = (album, { secret, name }) => json(`${api(album)}/guests`, { secret, name });
export const addPhoto = (album, id, secret) => json(`${api(album)}/photos`, { id, secret });
export const upload = (album, id, size, body) => call(photoUrl(album, id, size), { method: 'PUT', body });

// --- Organizer ---

export const login = async (_email, password) => { await json('/api/login', { password }); return true; };
export const logout = () => call('/api/logout', { method: 'POST' });
export const listAlbums = () => call('/api/albums');
// Without an id it makes a new album. Returns the album's id.
export const saveAlbum = async ({ id, ...details }) =>
  (id ? await json(api(id), details, 'PUT') : await json('/api/albums', details)).id;
export const setCover = (album, photo) => json(`${api(album)}/cover`, { photo }, 'PUT');
export const deletePhotos = (album, ids) => json(`${api(album)}/photos`, { ids }, 'DELETE');
export const deleteAlbum = (album) => call(api(album), { method: 'DELETE' });
// The whole album is packed by the server, because the originals may not fit in the browser.
export async function download(album, title, chosen, progress) {
  if (chosen.all) location.href = `${api(album)}/zip`;
  else await saveZip(title, chosen, (id) => photoUrl(album, id, 'original'), progress);
}
