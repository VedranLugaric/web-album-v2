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

// Resizing on the phone keeps the server idle when everyone uploads at once.
async function prepare({ key, file }) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw Object.assign(new Error('Ovaj format slike nije podržan.'), { permanent: true });
    });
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

// Without a secret it is the couple's own cover photo, which only the organizer may add.
export async function sendPhoto(backend, album, photo, secret = null) {
  const { id, ...versions } = await prepare(photo);
  await retry(() => backend.addPhoto(album, id, secret));
  for (const size of backend.sizes) await retry(() => backend.upload(album, id, size, versions[size])); // the last one publishes it
  return id;
}
