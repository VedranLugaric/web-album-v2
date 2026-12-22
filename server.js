import express from 'express';
import archiver from 'archiver';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { once } from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'docs');
const DATA = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const PORT = Number(process.env.PORT || 3000);
const BASE_URL = process.env.BASE_URL?.replace(/\/+$/, '');
const MB = 1024 * 1024;
const MAX_BYTES = { thumb: 1 * MB, view: 5 * MB, original: 50 * MB };
const MIN_FREE_BYTES = 1024 * MB;

fs.mkdirSync(DATA, { recursive: true });

function loadPassword() {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  const file = path.join(DATA, 'admin-password.txt');
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(9).toString('base64url'));
  console.log(`Lozinka organizatora je u datoteci ${file}`);
  return fs.readFileSync(file, 'utf8').trim();
}
const PASSWORD = loadPassword();
const SESSION = crypto.createHmac('sha256', PASSWORD).update('web-album-session').digest('hex');

// The disk is the database; this index is rebuilt from it on every start.
// shortcut: the index lives in one process, move it to a real database before running several instances.
const albums = new Map();
for (const id of fs.readdirSync(DATA)) {
  const dir = path.join(DATA, id);
  if (!fs.existsSync(path.join(dir, 'album.json'))) continue;
  const photos = new Map();
  for (const sub of ['thumb', 'view', 'original'])
    for (const file of fs.readdirSync(path.join(dir, sub)).sort()) {
      if (file.endsWith('.tmp')) fs.rmSync(path.join(dir, sub, file));
      else if (sub === 'original') photos.set(file.match(/_([a-f0-9]{32}_\d+x\d+)\./)[1], file);
    }
  albums.set(id, { ...JSON.parse(fs.readFileSync(path.join(dir, 'album.json'), 'utf8')), id, dir, photos });
}

const safeEqual = (a, b) => {
  const hash = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
};
const isAdmin = (req) =>
  safeEqual(/(?:^|;\s*)session=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1] ?? '', SESSION);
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
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex',
    'Referrer-Policy': 'no-referrer',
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
app.param('photo', (_req, _res, next, id) =>
  next(/^[a-f0-9]{32}_\d{1,4}x\d{1,4}$/.test(id) ? undefined : fail(404, 'Slika ne postoji.')));

const publicDetails = ({ name, subtitle, date, cover, photos }) =>
  ({ name, subtitle, date, cover: photos.has(cover) ? cover : null });

// --- Guests: anyone with the album link ---

app.get('/api/albums/:album', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.json({ ...publicDetails(req.album), admin: isAdmin(req), photos: [...req.album.photos.keys()].reverse() });
});

app.get('/api/albums/:album/photos/:photo/:size', async (req, res) => {
  const { photo, size } = req.params;
  if (!['thumb', 'view'].includes(size) || !req.album.photos.has(photo)) throw fail(404, 'Slika ne postoji.');
  res.sendFile(`${photo}.jpg`, {
    root: path.join(req.album.dir, size),
    maxAge: '30d',
    immutable: true,
    cacheControl: true,
  });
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
  const name = `${Date.now()}_${photo}.${type}`;
  album.photos.set(photo, name);
  try {
    await fsp.rename(tmp, path.join(album.dir, 'original', name));
  } catch (err) {
    album.photos.delete(photo);
    await fsp.rm(tmp, { force: true });
    throw err;
  }
  res.sendStatus(201);
});

// --- Organizer: password ---

let failures = 0;
setInterval(() => (failures = 0), 60_000).unref();
app.post('/api/login', express.json(), (req, res) => {
  if (failures >= 20) throw fail(429, 'Previše pokušaja. Pričekajte minutu.');
  if (!safeEqual(req.body?.password ?? '', PASSWORD)) {
    failures++;
    throw fail(401, 'Pogrešna lozinka.');
  }
  res.cookie('session', SESSION, {
    httpOnly: true,
    sameSite: 'strict',
    secure: Boolean(BASE_URL?.startsWith('https:')),
    maxAge: 90 * 24 * 3600 * 1000,
  });
  res.sendStatus(204);
});

const admin = (req, _res, next) => next(isAdmin(req) ? undefined : fail(401, 'Potrebna je prijava.'));

app.get('/api/albums', admin, async (req, res) => {
  const base = await publicUrl(req);
  res.set('Cache-Control', 'no-store');
  res.json([...albums.values()]
    .sort((a, b) => b.created - a.created)
    .map((album) => ({
      ...publicDetails(album), id: album.id, count: album.photos.size, url: `${base}/album.html#${album.id}`,
    })));
});

function readDetails(body) {
  const name = String(body?.name ?? '').trim();
  const subtitle = String(body?.subtitle ?? '').trim();
  const date = body?.date || null;
  if (!name || name.length > 80) throw fail(400, 'Upišite imena do 80 znakova.');
  if (subtitle.length > 80) throw fail(400, 'Opis može imati do 80 znakova.');
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw fail(400, 'Datum nije ispravan.');
  return { name, subtitle, date };
}

// Written beside the old file and swapped in, so a crash never leaves half of it.
async function saveDetails(album, changes) {
  const { name, subtitle, date, cover, created } = { ...album, ...changes };
  const file = path.join(album.dir, 'album.json');
  await fsp.writeFile(`${file}.tmp`, JSON.stringify({ name, subtitle, date, cover, created }));
  await fsp.rename(`${file}.tmp`, file);
  Object.assign(album, changes);
}

app.post('/api/albums', admin, express.json(), async (req, res) => {
  const details = readDetails(req.body);
  const id = crypto.randomBytes(12).toString('hex');
  const album = { id, created: Date.now(), cover: null, dir: path.join(DATA, id), photos: new Map() };
  for (const sub of ['thumb', 'view', 'original']) await fsp.mkdir(path.join(album.dir, sub), { recursive: true });
  await saveDetails(album, details);
  albums.set(id, album);
  res.status(201).json({ id });
});

app.put('/api/albums/:album', admin, express.json(), async (req, res) => {
  await saveDetails(req.album, readDetails(req.body));
  res.json({ id: req.album.id });
});

app.put('/api/albums/:album/cover', admin, express.json(), async (req, res) => {
  const cover = req.body?.photo;
  if (!req.album.photos.has(cover)) throw fail(404, 'Slika ne postoji.');
  await saveDetails(req.album, { cover });
  res.sendStatus(204);
});

app.get('/api/albums/:album/zip', admin, async (req, res) => {
  res.attachment(`${req.album.name}.zip`);
  const zip = archiver('zip', { store: true }); // photos are already compressed
  for (const name of req.album.photos.values())
    zip.file(path.join(req.album.dir, 'original', name), { name });
  zip.finalize();
  await pipeline(zip, res);
});

app.delete('/api/albums/:album/photos/:photo', admin, async (req, res) => {
  const { album, params: { photo } } = req;
  const name = album.photos.get(photo);
  if (!name) throw fail(404, 'Slika ne postoji.');
  await fsp.rm(path.join(album.dir, 'original', name), { force: true });
  album.photos.delete(photo);
  for (const kind of ['thumb', 'view']) await fsp.rm(path.join(album.dir, kind, `${photo}.jpg`), { force: true });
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
