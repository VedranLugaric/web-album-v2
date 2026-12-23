const form = new Intl.PluralRules('hr');
const counter = (one, few, other) => (n) => `${n} ${{ one, few, other }[form.select(n)]}`;
export const photoCount = counter('slika', 'slike', 'slika');
export const guestCount = counter('gost', 'gosta', 'gostiju');

export const fileSize = (bytes) =>
  bytes < 1e9 ? `${Math.ceil(bytes / 1e6)} MB` : `${(bytes / 1e9).toLocaleString('hr', { maximumFractionDigits: 1 })} GB`;

// "Ana i Marko" -> ["Ana", "i", "Marko"]; a title without a connector stays in one piece.
export function splitNames(name) {
  const m = /^(.+?)\s+(i|&|\+)\s+(.+)$/i.exec(name.trim());
  return m ? m.slice(1) : [name.trim()];
}

// "2026-09-12" -> "12. rujna 2026."; built from its parts so the time zone cannot move the day
export function dateText(iso, month = 'long') {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('hr', { day: 'numeric', month, year: 'numeric' }).format(new Date(y, m - 1, d));
}

// A photo's id ends with its size, so its place on the page is reserved before it loads.
// Panoramas and tall screenshots are cropped to at most 2:1.
export function ratio(id) {
  const [, w, h] = /_(\d+)x(\d+)$/.exec(id);
  return Math.min(2, Math.max(0.5, w / h || 1));
}

// Who added the photos, by the alphabet: name -> how many. A guest may have used two phones, so the name decides.
export function signatures({ photos, guests }) {
  const counts = new Map();
  for (const { guest } of photos) counts.set(guests[guest], (counts.get(guests[guest]) ?? 0) + 1);
  counts.delete(''); // the visitor's own photos in the sample album
  return new Map([...counts].sort(([a], [b]) => a.localeCompare(b, 'hr')));
}
export const signedBy = ({ photos, guests }, name) => photos.filter((p) => !name || guests[p.guest] === name);

// Where a swipe leads: 1 to the next photo, -1 to the previous one, 0 back. x is how far the finger has moved the photo, in
// pixels, and speed how fast it let go of it, in pixels per millisecond. A quick flick is enough, a slow move must be longer.
export const swiped = (x, speed, width) =>
  ((Math.abs(speed) > 0.3 ? x * speed > 0 : Math.abs(x) > width / 3) ? -Math.sign(x) : 0);

// A guest's name as it is stored: no invisible characters that could pass for someone else's name, single spaces.
export const cleanName = (text) =>
  String(text ?? '').normalize('NFC').replace(/(?!\u200d)[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();

// The same name inside a ZIP, where it must not turn into a folder.
export const fileName = (name) => name.replace(/[\\/:*?"<>|]/g, '').replace(/^\.+/, '').trim() || 'gost';
