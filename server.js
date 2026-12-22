import express from 'express';
import { File } from 'node:buffer';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { once } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { cleanName, fileName } from './docs/text.js';
import { downloadZip } from './docs/vendor/client-zip.js';
import { entryName } from './docs/zip.js';

globalThis.File ??= File; // the ZIP library expects it, Node 18 keeps it in node:buffer

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'docs');
const DATA = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const PORT = Number(process.env.PORT || 3000);
const BASE_URL = process.env.BASE_URL?.replace(/\/+$/, '');
const HTTPS = Boolean(BASE_URL?.startsWith('https:'));
const MB = 1024 * 1024;
const MAX_BYTES = { thumb: 1 * MB, view: 5 * MB, original: 50 * MB };
const MIN_FREE_BYTES = 1024 * MB;

fs.mkdirSync(DATA, { recursive: true });

function loadPassword() {
  const chosen = process.env.ADMIN_PASSWORD;
  if (chosen && chosen.length < 12) throw new Error('ADMIN_PASSWORD mora imati barem 12 znakova.');
  if (chosen) return chosen;
  const file = path.join(DATA, 'admin-password.txt');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(12).toString('base64url'), { mode: 0o600 });
  console.log(`Lozinka organizatora je u datoteci ${file}`);
  return fs.readFileSync(file, 'utf8').trim();
}
const PASSWORD = loadPassword();
const hash = (text) => crypto.createHash('sha256').update(String(text)).digest('hex');

// The disk is the database; this index is rebuilt from it on every start.
// shortcut: the index lives in one process, move it to a real database before running several instances.
const albums = new Map();
const opened = (album) => ({ ...album, waiting: new Map(), saving: Promise.resolve() }); // waiting: photos announced, not yet here
for (const id of fs.readdirSync(DATA)) {
  const dir = path.join(DATA, id);
  if (!fs.existsSync(path.join(dir, 'album.json'))) continue;
  const photos = new Map(); // oldest first
  for (const sub of Object.keys(MAX_BYTES))
    for (const file of fs.readdirSync(path.join(dir, sub)).sort()) {
      if (file.endsWith('.tmp')) fs.rmSync(path.join(dir, sub, file));
      else if (sub === 'original') {
        const [, guest, photo] = /^\d+_(\d+)_([a-f0-9]{32}_\d+x\d+)\./.exec(file);
        photos.set(photo, { file, guest: Number(guest) });
      }
    }
  albums.set(id, opened({ ...JSON.parse(fs.readFileSync(path.join(dir, 'album.json'), 'utf8')), id, dir, photos }));
}

// Sign-ins are kept in memory: a restart ends them, and so does half a day without use.
const IDLE = 12 * 3600_000;
const COOKIE = HTTPS ? '__Host-session' : 'session';
const sessions = new Map(); // hash of the cookie -> last use
const sessionOf = (req) => hash(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{64})`).exec(req.headers.cookie || '')?.[1]);
const isAdmin = (req) => Date.now() - (sessions.get(sessionOf(req)) ?? 0) < IDLE;
const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });

function sniff(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.subarray(0, 8).toString('latin1') === '\x89PNG\r\n\x1a\n') return 'png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (b.toString('latin1', 4, 8) === 'ftyp') {
    const brand = b.toString('latin1', 8, 12);
    if (/^(hei[cxms]|hev[cx]|mif1|msf1)$/.test(brand)) return 'heic';
    if (/^avi[fs]$/.test(brand)) return 'avif';
  }
  return null;
}

// Streams the body to a temp file, so a dropped connection never leaves half a photo in the album.
async function receive(req, target, limit) {
  const tmp = `${target}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  let size = 0;
  let head = Buffer.alloc(0);
  const check = new Transform({
    transform(chunk, _enc, done) {
      size += chunk.length;
      if (size > limit) return done(fail(413, 'Slika je prevelika.'));
      if (head.length < 12) head = Buffer.concat([head, chunk.subarray(0, 12)]);
      done(null, chunk);
    },
  });
  try {
    await pipeline(req, check, fs.createWriteStream(tmp));
    const type = sniff(head);
    if (!type) throw fail(415, 'Datoteka nije podržana slika.');
    return { tmp, type };
  } catch (err) {
    await fsp.rm(tmp, { force: true });
    throw err;
  }
}

async function publicUrl(req) {
  if (BASE_URL) return BASE_URL;
  let host = req.headers.host;
  // A QR code pointing to "localhost" is useless on a phone, so use this computer's network address.
  if (/^(localhost|127\.0\.0\.1)(:|$)/.test(host)) {
    const socket = dgram.createSocket('udp4');
    try {
      socket.connect(53, '1.1.1.1'); // UDP connect only picks a route, nothing is sent
      await once(socket, 'connect');
      host = `${socket.address().address}:${PORT}`;
    } catch {
      // offline: keep localhost
    } finally {
      socket.close();
    }
  }
  return `http://${host}`;
}

const app = express();
app.disable('x-powered-by');
if (BASE_URL) app.set('trust proxy', ['loopback', 'uniquelocal']); // the HTTPS proxy in front knows the visitor's address
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex',
    'Referrer-Policy': 'no-referrer',
    ...(HTTPS && { 'Strict-Transport-Security': 'max-age=31536000' }),
  });
  next();
});
// config.js may point to Supabase; when this server runs, the app must use this server.
app.get('/config.js', (_req, res) => res.type('js').send("export default { url: '', key: '' };"));
app.use(express.static(PUBLIC));

app.param('album', (req, _res, next, id) => {
  req.album = albums.get(id);
  next(req.album ? undefined : fail(404, 'Album ne postoji.'));
});
const PHOTO_ID = /^[a-f0-9]{32}_\d{1,4}x\d{1,4}$/;
app.param('photo', (_req, _res, next, id) => next(PHOTO_ID.test(id) ? undefined : fail(404, 'Slika ne postoji.')));

const publicDetails = ({ name, subtitle, date, open, cover, photos }) =>
  ({ name, subtitle, date, open, cover: photos.has(cover) ? cover : null });
// Guest 0 is the couple, whose own cover photo is not one of the album's photos.
const guestPhotos = ({ photos }) => [...photos].filter(([, { guest }]) => guest).map(([id, photo]) => ({ id, ...photo }));

// Changes are written one after another, each beside the old file and then swapped in, so neither a crash
// nor two guests at the same moment can spoil it. change(album) returns what is different.
function update(album, change) {
  const work = async () => {
    const { name, subtitle, date, open, cover, created, guests } = { ...album, ...change(album) };
    const next = { name, subtitle, date, open, cover, created, guests };
    const file = path.join(album.dir, 'album.json');
    await fsp.writeFile(`${file}.tmp`, JSON.stringify(next));
    await fsp.rename(`${file}.tmp`, file);
    Object.assign(album, next);
  };
  return (album.saving = album.saving.then(work, work));
}

// --- Guests: anyone with the album link ---

app.get('/api/albums/:album', (req, res) => {
  const photos = guestPhotos(req.album).reverse().map(({ id, guest }) => ({ id, guest }));
  const guests = Object.fromEntries(photos.map(({ guest }) => [guest, req.album.guests[guest - 1].name]));
  res.set('Cache-Control', 'no-cache');
  res.json({ ...publicDetails(req.album), admin: isAdmin(req), photos, guests });
});

app.get('/api/albums/:album/photos/:photo/:size', async (req, res) => {
  const { album, params: { photo, size } } = req;
  const known = Object.hasOwn(MAX_BYTES, size) && album.photos.get(photo);
  if (!known || (size === 'original' && !isAdmin(req))) throw fail(404, 'Slika ne postoji.');
  if (size === 'original') return res.set('Cache-Control', 'no-store').sendFile(known.file, { root: path.join(album.dir, size), cacheControl: false });
  res.sendFile(`${photo}.jpg`, {
    root: path.join(album.dir, size),
    maxAge: '30d',
    immutable: true,
    cacheControl: true,
  });
});

// A guest is a device. It proves itself with a secret of its own; only the hash is kept here. Its number is its place on the list.
app.post('/api/albums/:album/guests', express.json(), async (req, res) => {
  const { secret } = req.body ?? {};
  const name = cleanName(req.body?.name);
  if (!/^[a-f0-9]{64}$/.test(secret)) throw fail(400, 'Neispravan zahtjev.');
  if (name.length < 2 || name.length > 40) throw fail(400, 'Ime može imati od 2 do 40 znakova.');
  const key = hash(secret);
  // A new name replaces the old one on every photo this device has ever added.
  for (const album of albums.values())
    if (album.guests.some((g) => g.key === key && g.name !== name))
      await update(album, ({ guests }) => ({ guests: guests.map((g) => (g.key === key ? { key, name } : g)) }));
  if (req.album.open && !req.album.guests.some((g) => g.key === key)) {
    if (req.album.guests.length >= 2000) throw fail(403, 'Album je pun.');
    await update(req.album, ({ guests }) => (guests.some((g) => g.key === key) ? {} : { guests: [...guests, { key, name }] }));
  }
  res.sendStatus(204);
});

// Registers a photo before its files are sent, so it is known who is adding it.
app.post('/api/albums/:album/photos', express.json(), (req, res) => {
  const { album, body: { id, secret } = {} } = req;
  if (!PHOTO_ID.test(id)) throw fail(400, 'Neispravan zahtjev.');
  if (!secret && !isAdmin(req)) throw fail(401, 'Potrebna je prijava.');
  for (const [old, { until }] of album.waiting) if (until < Date.now()) album.waiting.delete(old);
  let guest = 0;
  if (secret) {
    if (!album.open) throw fail(403, 'Dodavanje slika u ovaj album je završeno.');
    const key = hash(String(secret));
    guest = album.guests.findIndex((g) => g.key === key) + 1;
    if (!guest) throw fail(403, 'Upišite ime pa pokušajte ponovno.');
    const all = [...album.photos.values(), ...album.waiting.values()];
    if (all.filter((p) => p.guest === guest).length >= 1000) throw fail(403, 'Dodali ste najveći mogući broj slika.');
    if (all.length >= 10_000) throw fail(403, 'Album je pun.');
  }
  if (!album.photos.has(id) && !album.waiting.has(id)) album.waiting.set(id, { guest, until: Date.now() + 24 * 3600_000 });
  res.sendStatus(204);
});

// The phone sends thumb, view, then original; the original publishes the photo.
// The id comes from the phone, so repeating a request after a lost reply cannot create a duplicate.
app.put('/api/albums/:album/photos/:photo/:size', async (req, res) => {
  const { album } = req;
  const { photo, size } = req.params;
  const limit = MAX_BYTES[size];
  if (!Object.hasOwn(MAX_BYTES, size)) throw fail(404, 'Nepoznata veličina.');
  if (Number(req.headers['content-length']) > limit) throw fail(413, 'Slika je prevelika.');
  if (album.photos.has(photo)) {
    req.resume();
    return res.sendStatus(204);
  }
  const guest = album.waiting.get(photo)?.guest;
  if (guest === undefined) throw fail(403, 'Slika nije najavljena. Pokušajte ponovno.');
  if (guest && !album.open) throw fail(403, 'Dodavanje slika u ovaj album je završeno.');
  const disk = await fsp.statfs(DATA);
  if (disk.bavail * disk.bsize < MIN_FREE_BYTES) throw fail(507, 'Na serveru više nema mjesta.');

  const file = (kind) => path.join(album.dir, kind, `${photo}.jpg`);
  if (size !== 'original') {
    const { tmp, type } = await receive(req, file(size), limit);
    if (type !== 'jpg' || album.photos.has(photo)) {
      await fsp.rm(tmp, { force: true });
      if (type !== 'jpg') throw fail(415, 'Pregled mora biti JPEG.');
    } else await fsp.rename(tmp, file(size));
    return res.sendStatus(204);
  }

  if (!fs.existsSync(file('thumb')) || !fs.existsSync(file('view'))) throw fail(409, 'Nedostaje pregled slike.');
  const { tmp, type } = await receive(req, file('original'), limit);
  if (album.photos.has(photo)) {
    await fsp.rm(tmp, { force: true });
    return res.sendStatus(204);
  }
  const name = `${Date.now()}_${guest}_${photo}.${type}`;
  album.photos.set(photo, { file: name, guest });
  try {
    await fsp.rename(tmp, path.join(album.dir, 'original', name));
  } catch (err) {
    album.photos.delete(photo);
    await fsp.rm(tmp, { force: true });
    throw err;
  }
  album.waiting.delete(photo);
  res.sendStatus(201);
});

// --- Organizer: password ---

const failures = new Map(); // address -> wrong passwords in this quarter of an hour
setInterval(() => failures.clear(), 15 * 60_000).unref();
app.post('/api/login', express.json(), (req, res) => {
  if (failures.get(req.ip) >= 10) throw fail(429, 'Previše pokušaja. Pričekajte 15 minuta.');
  if (!crypto.timingSafeEqual(Buffer.from(hash(req.body?.password)), Buffer.from(hash(PASSWORD)))) {
    failures.set(req.ip, (failures.get(req.ip) ?? 0) + 1);
    throw fail(401, 'Pogrešna lozinka.');
  }
  const session = crypto.randomBytes(32).toString('hex');
  for (const [key, used] of sessions) if (Date.now() - used > IDLE) sessions.delete(key);
  sessions.set(hash(session), Date.now());
  res.cookie(COOKIE, session, { httpOnly: true, sameSite: 'strict', secure: HTTPS });
  res.sendStatus(204);
});
app.post('/api/logout', (req, res) => {
  sessions.delete(sessionOf(req));
  res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'strict', secure: HTTPS });
  res.sendStatus(204);
});

function admin(req, _res, next) {
  if (!isAdmin(req)) return next(fail(401, 'Potrebna je prijava.'));
  sessions.set(sessionOf(req), Date.now());
  next();
}

app.get('/api/albums', admin, async (req, res) => {
  const base = await publicUrl(req);
  const { blocks, bavail, bsize } = await fsp.statfs(DATA);
  res.set('Cache-Control', 'no-store');
  res.json({
    used: (blocks - bavail) * bsize,
    limit: blocks * bsize - MIN_FREE_BYTES,
    albums: [...albums.values()].sort((a, b) => b.created - a.created).map((album) => ({
      ...publicDetails(album), id: album.id, count: guestPhotos(album).length, url: `${base}/album.html#${album.id}`,
    })),
  });
});

function readDetails(body) {
  const name = String(body?.name ?? '').trim();
  const subtitle = String(body?.subtitle ?? '').trim();
  const date = body?.date || null;
  if (!name || name.length > 80) throw fail(400, 'Upišite imena do 80 znakova.');
  if (subtitle.length > 80) throw fail(400, 'Opis može imati do 80 znakova.');
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw fail(400, 'Datum nije ispravan.');
  return { name, subtitle, date, open: body.open !== false };
}

app.post('/api/albums', admin, express.json(), async (req, res) => {
  const details = readDetails(req.body);
  const id = crypto.randomBytes(12).toString('hex');
  const dir = path.join(DATA, id);
  for (const sub of Object.keys(MAX_BYTES)) await fsp.mkdir(path.join(dir, sub), { recursive: true });
  const album = opened({ id, dir, created: Date.now(), cover: null, guests: [], photos: new Map() });
  await update(album, () => details);
  albums.set(id, album);
  res.status(201).json({ id });
});

app.put('/api/albums/:album', admin, express.json(), async (req, res) => {
  const details = readDetails(req.body);
  await update(req.album, () => details);
  res.json({ id: req.album.id });
});

async function removePhoto(album, id) {
  const photo = album.photos.get(id);
  if (!photo) return;
  await fsp.rm(path.join(album.dir, 'original', photo.file), { force: true });
  album.photos.delete(id);
  for (const kind of ['thumb', 'view']) await fsp.rm(path.join(album.dir, kind, `${id}.jpg`), { force: true });
}

app.put('/api/albums/:album/cover', admin, express.json(), async (req, res) => {
  const { album, body } = req;
  const [cover, old] = [body?.photo, album.cover];
  if (!album.photos.has(cover)) throw fail(404, 'Slika ne postoji.');
  await update(album, () => ({ cover }));
  if (old !== cover && album.photos.get(old)?.guest === 0) await removePhoto(album, old);
  res.sendStatus(204);
});

app.get('/api/albums/:album/zip', admin, async (req, res) => {
  const { album } = req;
  async function* files() {
    for (const [i, { file, guest }] of guestPhotos(album).entries())
      yield {
        name: entryName(i, album.guests[guest - 1].name) + path.extname(file),
        lastModified: new Date(parseInt(file)),
        input: fs.createReadStream(path.join(album.dir, 'original', file)),
      };
  }
  res.attachment(`${fileName(album.name)}.zip`);
  await pipeline(Readable.fromWeb(downloadZip(files()).body), res);
});

app.delete('/api/albums/:album/photos', admin, express.json({ limit: '1mb' }), async (req, res) => {
  if (!Array.isArray(req.body?.ids)) throw fail(400, 'Neispravan zahtjev.');
  for (const id of req.body.ids) await removePhoto(req.album, id);
  res.sendStatus(204);
});

app.delete('/api/albums/:album', admin, async (req, res) => {
  const { id, dir, saving } = req.album;
  albums.delete(id);
  await saving.catch(() => {});
  await fsp.rm(dir, { recursive: true, force: true });
  res.sendStatus(204);
});

app.use((_req, _res, next) => next(fail(404, 'Stranica ne postoji.')));
app.use((err, req, res, _next) => {
  const dropped = req.destroyed && !req.complete;
  if (!err.status && !dropped) console.error(err);
  if (res.headersSent || res.destroyed) return res.destroy();
  if (!req.complete) res.set('Connection', 'close');
  res.status(err.status || 500).json({ error: err.expose ? err.message : 'Greška na serveru.' });
});

const server = app.listen(PORT, () => console.log(`Web album: http://localhost:${PORT}`));
server.requestTimeout = 30 * 60_000; // large originals over weak mobile signal
