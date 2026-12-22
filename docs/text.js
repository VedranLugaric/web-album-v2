// 1 slika, 2 slike, 5 slika, 21 slika
export function plural(n) {
  if ([2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)) return `${n} slike`;
  return `${n} slika`;
}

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
