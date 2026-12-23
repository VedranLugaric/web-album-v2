// A photo on the whole screen, signed by the guest who added it. Both pages use it.
import { animate, button, fadeIn, inSight, make, openDialog, script } from './dom.js?v=21886ede';
import { swiped } from './text.js?v=21886ede';

// url(id, size) and saveUrl(id, name) give the addresses, tileOf(id) the small photo on the page. tools are the
// organizer's buttons: { label: work(id) }, where work returns false when nothing was changed.
export function makeViewer({ url, saveUrl, tileOf, tools }) {
  let photos = []; // newest first
  let guests = {};
  let current = null;
  let ahead = 0; // which way the visitor goes through the photos, 0 until the first step
  let opened = 0; // when, in milliseconds

  // Five photos lie side by side with the current one in the middle, so quick steps always find the next one in its place.
  const slides = Array.from({ length: 5 }, () => {
    const img = make('img', { className: 'fades', decoding: 'async' });
    const photo = make('div', { className: 'photo' }, img);
    const credit = make('figcaption', { className: 'credit' });
    const el = make('figure', { className: 'slide' }, make('div', { className: 'mat' }, photo), credit);
    img.addEventListener('load', () => { if (dialog.open) load(); });
    return { id: null, el, photo, img, credit };
  });
  const strip = make('div', { className: 'strip' }, ...slides.map((slide) => slide.el));
  const stage = make('div', { className: 'stage' }, strip);
  const ambient = [1, 2].map(() => make('img', { className: 'ambient', alt: '' })); // two, so one can fade into the other
  const position = make('span', { className: 'position' });
  const save = make('a', { className: 'button', textContent: 'Spremi' });
  const extra = Object.entries(tools).map(([label, work]) => button(label, async () => {
    if (await work(current) !== false) close();
  }));
  const [prev, next] = [button('Prethodna', () => step(-1)), button('Sljedeća', () => step(1))];
  const close = () => dialog.close();
  const away = button('Zatvori', close);
  away.className = 'away';
  const dialog = make('dialog', { className: 'viewer dark' }, ...ambient,
    make('div', { className: 'viewer-bar' }, away, ...extra, save),
    stage,
    make('div', { className: 'viewer-bar' }, prev, position, next));
  dialog.setAttribute('aria-label', 'Pregled slike');
  document.body.append(dialog);

  const at = () => photos.findIndex((p) => p.id === current);
  const slideOf = (id) => slides.find((slide) => slide.id === id);

  // Puts the right photos around the current one. Also when something else changes, such as a guest's name.
  function arrange() {
    const i = at();
    const near = [-2, -1, 0, 1, 2].map((by) => photos[i + by]);
    const spare = slides.filter((slide) => !near.some((p) => p?.id === slide.id));
    near.forEach((p, n) => {
      const slide = (p && slideOf(p.id)) ?? spare.pop();
      slide.el.hidden = !p;
      if (slide.id !== p?.id) fill(slide, p?.id ?? null);
      if (!p) return;
      slide.el.style.setProperty('--at', n - 2);
      slide.el.inert = n !== 2;
      slide.img.alt = `Slika ${i + n - 1} od ${photos.length}`;
      slide.credit.replaceChildren(...(guests[p.guest] ? ['Foto by ', script(guests[p.guest])] : []));
    });
    position.textContent = `${i + 1} / ${photos.length}`;
    prev.disabled = i === 0;
    next.disabled = i === photos.length - 1;
    load();
  }
  function fill(slide, id) {
    slide.id = id;
    slide.img.removeAttribute('src');
    slide.img.classList.remove('loaded');
    if (!id) return;
    const [w, h] = id.split('_')[1].split('x');
    slide.photo.style.setProperty('--w', w);
    slide.photo.style.setProperty('--h', h);
    slide.photo.style.backgroundImage = `url("${url(id, 'thumb')}")`; // stands in for the large one
  }
  // The large one only for the current photo and then for the one the visitor is going to, which keeps the traffic low.
  function load() {
    const now = slideOf(current);
    fadeIn(now.img, url(current, 'view'));
    const then = photos[at() + ahead];
    if (then && now.img.complete) fadeIn(slideOf(then.id).img, url(then.id, 'view'));
  }

  function show(id) {
    current = id;
    ambient.reverse();
    ambient[0].src = url(id, 'thumb');
    ambient.forEach((el, i) => el.classList.toggle('lit', i === 0));
    save.download = `vjencanje-${id.slice(0, 8)}.jpg`;
    save.href = saveUrl(id, save.download);
    arrange();
  }

  // --- Sliding: the current photo changes at once, and the strip then glides from where it was to its place ---

  let motion = null;
  const shift = () => new DOMMatrix(getComputedStyle(strip).transform).m41; // how far the strip is from its place, in pixels
  function hold(x) {
    strip.style.transform = x ? `translateX(${x}px)` : '';
    motion?.cancel();
  }
  // speed is that of the finger which has let it go, in pixels per millisecond
  function rest(x, speed) {
    hold(0);
    if (!x) return;
    const width = stage.clientWidth;
    const from = Math.max(-2 * width, Math.min(2 * width, x)); // there are no photos further than that
    const way = Math.abs(from);
    motion = animate(strip, { transform: [`translateX(${from}px)`, 'none'] },
      Math.max(250, Math.min(300 + way / 4, 2.3 * way / Math.abs(speed))), { easing: 'cubic-bezier(.3, .7, .2, 1)' });
  }
  function step(by, speed = 0) {
    const from = shift();
    const other = by && photos[at() + by];
    if (!other) return rest(from, speed);
    ahead = by;
    show(other.id);
    rest(from + by * stage.clientWidth, speed);
  }

  // On an enlarged page the finger moves that page, in all directions.
  const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.01;
  window.visualViewport?.addEventListener('resize', () => document.documentElement.classList.toggle('zoomed', zoomed()));

  let touch = null; // the finger that moves the photo
  stage.addEventListener('touchstart', (e) => {
    if (e.touches.length > 1 || zoomed()) return letGo(e);
    const [{ clientX: x, clientY: y }] = e.touches;
    touch = { x, y, from: shift(), going: false, speed: 0 };
    hold(touch.from);
  }, { passive: true });
  stage.addEventListener('touchmove', (e) => {
    if (!touch) return;
    const [{ clientX: x, clientY: y }] = e.touches;
    const now = e.timeStamp;
    if (!touch.going) {
      const [across, down] = [Math.abs(x - touch.x), Math.abs(y - touch.y)];
      if (Math.max(across, down) < 8) return;
      if (down > across) return letGo(e);
      Object.assign(touch, { going: true, x, last: x, time: now }); // from here on, so the photo does not jump
    }
    if (now > touch.time) touch.speed = (touch.speed + 2 * (x - touch.last) / (now - touch.time)) / 3;
    Object.assign(touch, { last: x, time: now });
    const to = touch.from + x - touch.x;
    hold(photos[at() - Math.sign(to)] ? to : to / 3); // after the last photo it only gives way a little
  }, { passive: true });
  function letGo(e) {
    if (!touch) return;
    const speed = touch.going && e.timeStamp - touch.time < 80 ? touch.speed : 0; // it may have stopped before it was lifted
    const by = touch.going ? swiped(shift(), speed, stage.clientWidth) : 0;
    touch = null;
    step(by, speed);
  }
  stage.addEventListener('touchend', letGo);
  stage.addEventListener('touchcancel', letGo);
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  });

  // --- Opening and closing ---

  // The photo grows out of its tile on the page and shrinks back into it. It only fades when the tile is not in sight.
  function grow(back) {
    const { photo } = slideOf(current);
    const run = (name, small, full) =>
      animate(photo, { [name]: back ? [full, small] : [small, full] }, back ? 350 : 450, { fill: back ? 'forwards' : 'none' });
    const box = photo.getBoundingClientRect();
    const tile = tileOf(current)?.getBoundingClientRect();
    if (!box.width || !tile || !inSight(tile)) return run('opacity', 0, 1);
    const scale = Math.max(tile.width / box.width, tile.height / box.height);
    const x = tile.left + tile.width / 2 - box.left - box.width / 2;
    const y = tile.top + tile.height / 2 - box.top - box.height / 2;
    run('transform', `translate(${x}px, ${y}px) scale(${scale})`, 'none');
    const cut = [box.height - tile.height / scale, box.width - tile.width / scale].map((side) => side / 2);
    if (Math.max(...cut) > 1) run('clipPath', `inset(${cut[0]}px ${cut[1]}px)`, 'inset(-9px)'); // the tile shows only a part
  }

  dialog.addEventListener('close', () => {
    for (const { img } of slides) if (!img.classList.contains('loaded')) img.removeAttribute('src'); // stops the download
    grow(true);
  });
  // A tap beside the photo closes it, except for the second half of a double click that has just opened it.
  dialog.addEventListener('click', (e) => {
    if (!e.target.closest('.photo, button, a') && performance.now() - opened > 500) close();
  });

  return {
    open(id) {
      opened = performance.now();
      ahead = 0;
      for (const { photo } of slides) for (const shrinking of photo.getAnimations()) shrinking.cancel();
      hold(0);
      show(id);
      openDialog(dialog);
      grow();
    },
    update(album) {
      ({ photos, guests } = album);
      for (const el of extra) el.hidden = !album.admin;
      if (!dialog.open) return;
      if (at() < 0) close(); // the photo has just been deleted
      else arrange();
    },
  };
}
