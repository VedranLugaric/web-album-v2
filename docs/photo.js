// Prepares a photo on the phone and sends it. Used by guests and for the couple's cover photo.

// randomUUID is missing on plain http, which is how the app is tried out on a home network.
export const randomKey = (bytes) =>
  [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
export const newPhoto = (file) => ({ key: randomKey(16), file });

const fit = (img, max) => {
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  return [img.naturalWidth, img.naturalHeight].map((side) => Math.max(1, Math.round(side * scale)));
};

// Drawing the photo again also leaves out what the phone hides in the file, such as the place it was taken.
async function toJpeg(img, max, quality) {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = fit(img, max);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', quality));
  canvas.width = canvas.height = 0; // iOS frees canvas memory late otherwise
  if (!blob) throw new Error('Slika se ne može obraditi.');
  return blob;
}

// Android's photo picker takes the length of a photo from its own list. When that is wrong, as it seems to be for some
// photos from WhatsApp, the browser refuses to read the file. Its pieces can still be read, up to where it really ends.
export async function collect(file) {
  const pieces = [];
  for (let at = 0, size = 2 ** 20; size >= 1;) {
    const piece = await file.slice(at, at + size).arrayBuffer().catch(() => null);
    if (piece?.byteLength) {
      pieces.push(piece);
      at += piece.byteLength;
    } else size /= 2;
  }
  return new Blob(pieces, { type: file.type });
}
// With a type that is not a picture among the accepted ones, Android offers the gallery and the files instead of its picker.
export const useFileChooser = (input) => { input.accept = 'image/*,application/x-album'; };

// Resizing on the phone keeps the server idle when everyone uploads at once. Returns null for what is not a photo.
async function prepare(key, file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    if (!await img.decode().then(() => true, () => false)) return null;
    return {
      id: `${key}_${fit(img, 2048).join('x')}`,
      thumb: await toJpeg(img, 560, 0.72),
      view: await toJpeg(img, 2048, 0.8),
      original: file,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function retry(work) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (err) {
      if (!err.status) err.message = 'Veza je prekinuta.';
      err.permanent = [413, 415].includes(err.status);
      const worthRetrying = !err.status || err.status === 429 || (err.status >= 500 && err.status !== 507);
      if (!worthRetrying || attempt === 3) throw err;
    }
    await new Promise((done) => setTimeout(done, 1000 * 2 ** attempt * (0.5 + Math.random())));
  }
}

async function open({ key, file }) {
  let photo = await prepare(key, file);
  if (photo) return photo;
  const copy = /^(image\/|$)/.test(file.type) ? await collect(file) : file; // a film would only fill the memory
  photo = await prepare(key, copy);
  if (photo) return photo;
  const unread = !copy.size || copy.size !== file.size;
  throw Object.assign(new Error(unread ? 'Preglednik nije uspio pročitati sliku. Odaberite je ponovno, po mogućnosti iz Galerije.'
    : 'Ovaj format slike nije podržan.'), { status: 415, permanent: true, unread });
}

// Without a secret it is the couple's own cover photo, which only the organizer may add.
export async function sendPhoto(backend, album, photo, secret = null) {
  const { id, ...versions } = await open(photo);
  await retry(() => backend.addPhoto(album, id, secret));
  for (const size of backend.sizes) await retry(() => backend.upload(album, id, size, versions[size])); // the last one publishes it
  return id;
}
