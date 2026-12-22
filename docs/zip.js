// Packs photos into one ZIP on the organizer's computer; each file carries the name of the guest who added it.
import { fileName } from './text.js?v=bfb23dcd';
import { downloadZip } from './vendor/client-zip.js';

export const entryName = (i, guest) => `${String(i + 1).padStart(4, '0')} ${fileName(guest ?? '')}`;

export async function saveZip(title, { photos, guests }, urlOf, progress) {
  const oldestFirst = [...photos].reverse();
  async function* files() {
    for (const [i, { id, guest }] of oldestFirst.entries()) {
      progress(`${i + 1} / ${photos.length}`);
      const input = await fetch(urlOf(id));
      if (!input.ok) throw Object.assign(new Error('Preuzimanje je prekinuto. Pokušajte ponovno.'), { status: input.status });
      const type = { 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/avif': 'avif' }[input.headers.get('content-type')];
      yield { name: `${entryName(i, guests[guest])}.${type ?? 'jpg'}`, input };
    }
  }
  const url = URL.createObjectURL(await downloadZip(files()).blob());
  Object.assign(document.createElement('a'), { href: url, download: `${fileName(title)}.zip` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
