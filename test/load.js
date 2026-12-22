// Usage: npm run loadtest -- [guests] [photos per guest] [MB per photo]
import { jpeg, newId, start } from './helper.js';

const [guests = 150, perGuest = 3, mb = 4] = process.argv.slice(2).map(Number);
const s = await start(3902);
const times = { list: [], upload: [], image: [] };
let errors = 0;
const [thumb, view, original] = [jpeg(40_000), jpeg(500_000), jpeg(mb * 1024 * 1024)];

async function timed(kind, url, options) {
  const t = performance.now();
  try {
    const res = await fetch(url, options);
    await res.arrayBuffer();
    if (!res.ok) throw new Error(`${res.status} ${url}`);
  } catch (err) {
    if (errors++ < 5) console.error(err.message, err.cause?.code ?? '');
  }
  times[kind].push(performance.now() - t);
}

async function guest() {
  await timed('list', s.page);
  for (let i = 0; i < perGuest; i++) {
    const url = `${s.album}/photos/${newId()}`;
    await timed('image', `${url}/thumb`, { method: 'PUT', body: thumb });
    await timed('image', `${url}/view`, { method: 'PUT', body: view });
    await timed('upload', `${url}/original`, { method: 'PUT', body: original });
    await timed('list', s.album);
    await timed('image', `${url}/thumb`);
  }
}

const t = performance.now();
await Promise.all(Array.from({ length: guests }, guest));
const seconds = (performance.now() - t) / 1000;
const { photos } = await (await fetch(s.album)).json();
console.log(`${guests} gostiju istovremeno, ${photos.length}/${guests * perGuest} slika spremljeno, ${errors} grešaka, ${seconds.toFixed(1)} s`);
for (const [kind, list] of Object.entries(times)) {
  list.sort((a, b) => a - b);
  console.log(`${kind}: medijan ${list[list.length >> 1].toFixed(0)} ms, p95 ${list[Math.floor(list.length * 0.95)].toFixed(0)} ms`);
}
await s.stop();
process.exit(errors || photos.length !== guests * perGuest ? 1 : 0);
