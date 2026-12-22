// Load test against the real project from docs/config.js. Uses about 60 MB of storage and 15 MB of traffic.
// Usage: node test/load-supabase.js <album id> [guests] [photos per guest]
import { device, jpeg, newId } from './helper.js';
import config from '../docs/config.js';

const [album, guests = 100, perGuest = 1] = process.argv.slice(2);
globalThis.localStorage = { getItem: () => null };
if (process.env.SUPABASE_URL) Object.assign(config, { url: process.env.SUPABASE_URL, key: 'test' });
if (!config.url || !album) throw new Error('Popunite docs/config.js i navedite ID testnog albuma.');
const api = await import('../docs/backend-supabase.js');

const [thumb, view] = [jpeg(35_000), jpeg(550_000)];
const times = { album: [], small: [], upload: [], image: [] };
const errors = [];
async function timed(kind, work) {
  const t = performance.now();
  try { await work(); } catch (err) { errors.push(`${kind}: ${err.status ?? ''} ${err.code ?? ''} ${err.message}`); }
  times[kind].push(performance.now() - t);
}
const before = (await api.getAlbum(album)).photos.length;
const t = performance.now();
await Promise.all(Array.from({ length: Number(guests) }, async (_, n) => {
  const me = device(`Gost ${n}`);
  await timed('small', () => api.join(album, me));
  for (let i = 0; i < perGuest; i++) {
    const id = newId();
    await timed('album', () => api.getAlbum(album));
    await timed('small', () => api.addPhoto(album, id, me.secret));
    await timed('upload', () => api.upload(album, id, 'thumb', thumb));
    await timed('upload', () => api.upload(album, id, 'view', view));
    await timed('image', async () => {
      const res = await fetch(api.photoUrl(album, id, 'thumb'));
      await res.arrayBuffer();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    });
  }
}));
const saved = (await api.getAlbum(album)).photos.length - before;
console.log(`${guests} gostiju istovremeno, ${saved}/${guests * perGuest} slika spremljeno, ${errors.length} grešaka, ${((performance.now() - t) / 1000).toFixed(1)} s`);
for (const [kind, list] of Object.entries(times)) {
  list.sort((a, b) => a - b);
  console.log(`${kind}: medijan ${list[list.length >> 1].toFixed(0)} ms, p95 ${list[Math.floor(list.length * 0.95)].toFixed(0)} ms`);
}
[...new Set(errors)].slice(0, 5).forEach((e) => console.log(e));
process.exit(errors.length ? 1 : 0);
