// Backend for Supabase; the rules it relies on are in supabase/setup.sql.
import config from './config.js';
import { saveZip } from './zip.js?v=21886ede';

// Originals are not kept: the free plan has 1 GB.
export const sizes = ['thumb', 'view'];
export const loginNeedsEmail = true;

const root = config.url.replace(/\/+$/, '');
const BUCKET = 'album-photos';
const path = (album, id, size) => `${album}/${size}/${id}.jpg`;
export const photoUrl = (album, id, size) => `${root}/storage/v1/object/public/${BUCKET}/${path(album, id, size)}`;
export const downloadUrl = (album, id, name) => `${photoUrl(album, id, 'view')}?download=${encodeURIComponent(name)}`;

function errorFrom(status, body) {
  // Storage may answer HTTP 400 with the real status in the body.
  status = Number(body.statusCode) || status;
  const code = body.error_code || body.code || body.error;
  const message = {
    P0001: body.message, // raised by our own functions
    42501: 'Nemate pristup. Prijavite se ponovno.',
    invalid_credentials: 'Pogrešan e-mail ili lozinka.',
    mfa_verification_failed: 'Kod nije točan. Upišite onaj koji aplikacija upravo prikazuje.',
    mfa_challenge_expired: 'Kod je istekao. Pokušajte ponovno.',
    same_password: 'Nova lozinka mora biti drugačija od stare.',
    weak_password: 'Lozinka mora imati barem 12 znakova.',
    validation_failed: 'Lozinka je preduga, može imati najviše 72 znaka.',
  }[code] ?? { 413: 'Slika je prevelika.', 429: 'Previše pokušaja. Pričekajte minutu.' }[status] ?? 'Greška na serveru.';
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
const rpc = (name, args, token) => json(`/rest/v1/rpc/album_${name}`, args, { token });

// --- Session (organizer only) ---

const SESSION = 'web-album-session';
const IDLE = 12 * 3600_000; // a forgotten computer signs itself out
const store = (s) => localStorage.setItem(SESSION, JSON.stringify({ ...s, used: Date.now() }));
const keep = ({ access_token, refresh_token, expires_in }) =>
  store({ access_token, refresh_token, expires: Date.now() + expires_in * 1000 });
function session() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION));
    if (s && Date.now() - (s.used ?? 0) < IDLE) return s;
    localStorage.removeItem(SESSION);
  } catch {
    // the browser does not allow storage: a guest who can still look at the album
  }
  return null;
}

async function adminToken() {
  const s = session();
  if (!s) throw Object.assign(new Error('Potrebna je prijava.'), { status: 401 });
  if (s.expires - Date.now() > 60_000) {
    store(s);
    return s.access_token;
  }
  try {
    keep(await json('/auth/v1/token?grant_type=refresh_token', { refresh_token: s.refresh_token }));
  } catch (err) {
    if (!(err.status < 500)) throw err;
    localStorage.removeItem(SESSION);
    throw Object.assign(new Error('Prijava je istekla.'), { status: 401 });
  }
  return session().access_token;
}

const verified = (user) => user.factors?.find((f) => f.status === 'verified')?.id ?? null;
async function verify(token, factor, code) {
  const { id } = await call(`/auth/v1/factors/${factor}/challenge`, { token });
  keep(await json(`/auth/v1/factors/${factor}/verify`, { challenge_id: id, code }, { token }));
}

let halfway = null; // the password was right, the code from the phone is still missing
// Returns false when the code is needed too; then confirmLogin finishes the sign-in.
export async function login(email, password) {
  const first = await json('/auth/v1/token?grant_type=password', { email, password });
  const factor = verified(first.user);
  if (factor) halfway = [first.access_token, factor];
  else keep(first);
  return !factor;
}
export const confirmLogin = (code) => verify(...halfway, code);
export async function logout() {
  const token = await adminToken().catch(() => null);
  localStorage.removeItem(SESSION);
  if (token) await call('/auth/v1/logout?scope=local', { token });
}

// Who is signed in; factor is there only with two-step sign-in.
export async function account() {
  const user = await call('/auth/v1/user', { method: 'GET', token: await adminToken() });
  return { email: user.email, factor: verified(user) };
}

// Two-step sign-in with an authenticator app.
export const twoStep = {
  current: async () => (await account()).factor,
  start: async () => {
    const { id, totp } = await json('/auth/v1/factors', { factor_type: 'totp', issuer: 'Album s vjenčanja' }, { token: await adminToken() });
    return { id, uri: totp.uri, secret: totp.secret };
  },
  finish: async (id, code) => verify(await adminToken(), id, code),
  stop: async (id) => call(`/auth/v1/factors/${id}`, { method: 'DELETE', token: await adminToken() }),
};

// Signs in once more, because a computer left signed in must not be enough for what follows.
async function prove({ email, password, code }) {
  try {
    if (!await login(email, password)) await confirmLogin(code);
  } catch (err) {
    if (err.code === 'invalid_credentials') err.message = 'Vaša lozinka nije točna.';
    throw err;
  }
  return adminToken();
}
// Supabase then ends the sign-ins on all other devices.
export async function changePassword(proof, password) {
  const token = await prove(proof);
  await json('/auth/v1/user', { password, current_password: proof.password }, { method: 'PUT', token });
}
export const admins = {
  list: async () => rpc('admins', {}, await adminToken()),
  add: async (proof, email, password) => rpc('add_admin', { p_email: email, p_password: password }, await prove(proof)),
  remove: async (email) => rpc('remove_admin', { p_email: email }, await adminToken()),
  handOver: async (proof, email) => rpc('hand_over', { p_email: email }, await prove(proof)),
};

// --- Guests ---

const cache = new Map();

export async function getAlbum(album) {
  const ask = (after) => rpc('get', { p_album: album, p_after: after });
  const old = cache.get(album);
  let now = await ask(old?.last ?? null);
  if (!now) return null;
  if (old) now.photos = [...now.photos, ...old.photos];
  // A deleted or late-arriving photo makes the counts differ; then fetch the full list again.
  if (now.photos.length !== now.count) now = await ask(null);
  cache.set(album, now);
  return { ...now, admin: Boolean(session()) };
}

export const join = (album, { secret, name }) => rpc('join', { p_album: album, p_secret: secret, p_name: name });
export const addPhoto = async (album, id, secret) =>
  rpc('add_photo', { p_album: album, p_photo: id, p_secret: secret }, secret ? null : await adminToken());

export async function upload(album, id, size, blob) {
  try {
    await call(`/storage/v1/object/${BUCKET}/${path(album, id, size)}`, {
      headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'max-age=86400' }, // a deleted photo must not linger in caches
      body: blob,
    });
  } catch (err) {
    if (err.status === 409) return; // an earlier attempt got through, only its reply was lost
    if (err.status === 403) err.message = 'Album je pun ili zatvoren.';
    throw err;
  }
}

// --- Organizer ---

// Removes the files that no longer belong to any photo, also those left by an interrupted deletion.
async function sweep() {
  const token = await adminToken();
  for (let round = 0; round < 10; round++) { // a full project is about four rounds of 1000 files
    const prefixes = await rpc('sweep', {}, token);
    if (!prefixes.length) return;
    await json(`/storage/v1/object/${BUCKET}`, { prefixes }, { method: 'DELETE', token });
  }
  throw Object.assign(new Error('Neke datoteke nisu obrisane. Pokušajte ponovno.'), { status: 500 });
}

export async function listAlbums() {
  const list = await rpc('list', {}, await adminToken());
  sweep().catch(() => {}); // not urgent, the next visit tries again
  return list;
}
// Without an id it makes a new album. Returns the album's id.
export const saveAlbum = async ({ id, name, subtitle, date, open }) =>
  rpc('save', { p_album: id ?? null, p_name: name, p_subtitle: subtitle, p_date: date || null, p_open: open }, await adminToken());
export const setCover = async (album, photo) => rpc('set_cover', { p_album: album, p_photo: photo }, await adminToken());
export async function deletePhotos(album, ids) {
  await rpc('delete_photos', { p_album: album, p_photos: ids }, await adminToken());
  await sweep();
}
export async function deleteAlbum(album) {
  await rpc('delete', { p_album: album }, await adminToken());
  await sweep();
}
export const download = (album, title, chosen, progress) => saveZip(title, chosen, (id) => photoUrl(album, id, 'view'), progress);
