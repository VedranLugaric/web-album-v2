// The sample album (album.html#primjer). Nothing is sent anywhere: added photos stay on the visitor's device.

export const sizes = ['thumb', 'view'];

// newest first
const coming = ['lights_1600x1066', 'cake_960x1280', 'confetti_960x720', 'disco_960x1200', 'flutes_960x1280', 'lights2_960x1280',
  'cake2_960x960', 'candles_1280x960', 'toast_960x960', 'setting_960x1280', 'bouquet_960x1280', 'rings_1280x960']
  .map((id, i) => ({ id, guest: 1 + (i * 3) % 4 }));
const photos = coming.splice(3); // the other three arrive while the visitor is looking, as they would during the wedding
const local = new Map();
const guests = { 0: '', 1: 'Iva Marić', 2: 'Petar', 3: 'Teta Ljubica', 4: 'Luka i Nina' };

export const photoUrl = (_album, id, size) =>
  local.get(id)?.[size] ?? `img/${id.split('_')[0]}${size === 'thumb' ? '-s.webp' : '.jpg'}`;
export const downloadUrl = (album, id) => photoUrl(album, id, 'view');

export async function getAlbum() {
  const now = [...photos];
  if (coming.length) photos.unshift(coming.pop());
  return {
    name: 'Ana i Marko',
    subtitle: 'Topla večer pod svjetlima',
    date: '2026-09-12',
    open: true,
    cover: null,
    photos: now,
    guests,
    admin: false,
  };
}

export async function join() {}
export async function addPhoto() {}
export async function upload(_album, id, size, blob) {
  local.set(id, { ...local.get(id), [size]: URL.createObjectURL(blob) });
  if (size === 'view') photos.unshift({ id, guest: 0 });
}
