// A photo on the whole screen, signed by the guest who added it. Both pages use it.
import { button, make, script } from './dom.js?v=bb4996f8';

// url(id, size) and saveUrl(id, name) give the addresses. tools are the organizer's buttons: { label: work(id) },
// where work returns false when nothing was changed.
export function makeViewer({ url, saveUrl, tools }) {
  let photos = []; // newest first
  let guests = {};
  let current = null;
  let closing = false;
  let opened = 0; // when, in milliseconds

  const ambient = make('img', { className: 'ambient', alt: '' });
  const photo = make('img');
  const stage = make('div', { className: 'stage' }, photo);
  const credit = make('p', { className: 'credit' });
  const position = make('span', { className: 'position' });
  const save = make('a', { className: 'button', textContent: 'Spremi' });
  const extra = Object.entries(tools).map(([label, work]) => button(label, async () => {
    if (await work(current) !== false) close();
  }));
  const [prev, next] = [button('Prethodna', () => step(-1)), button('Sljedeća', () => step(1))];
  const away = button('Zatvori', close);
  away.className = 'away';
  const dialog = make('dialog', { className: 'viewer dark' }, ambient,
    make('div', { className: 'viewer-bar' }, away, ...extra, save),
    stage, credit,
    make('div', { className: 'viewer-bar' }, prev, position, next));
  dialog.setAttribute('aria-label', 'Pregled slike');
  document.body.append(dialog);

  const at = () => photos.findIndex((p) => p.id === current);

  // Everything that may change while the photo stays open, such as a guest's new name.
  function describe() {
    const i = at();
    const guest = guests[photos[i].guest];
    photo.alt = `Slika ${i + 1} od ${photos.length}`;
    credit.replaceChildren(...(guest ? ['Foto by ', script(guest)] : []));
    position.textContent = `${i + 1} / ${photos.length}`;
    prev.disabled = i === 0;
    next.disabled = i === photos.length - 1;
  }

  function show(id) {
    current = id;
    const [w, h] = id.split('_')[1].split('x');
    photo.style.setProperty('--w', w);
    photo.style.setProperty('--h', h);
    photo.style.backgroundImage = `url("${url(id, 'thumb')}")`; // already loaded, stands in for the large one
    photo.src = url(id, 'view');
    ambient.src = url(id, 'thumb');
    save.download = `vjencanje-${id.slice(0, 8)}.jpg`;
    save.href = saveUrl(id, save.download);
    describe();
  }
  function step(by) {
    const other = photos[at() + by];
    if (other) show(other.id);
  }

  // Going back takes a moment; a second call in the meantime would leave the page.
  function close() {
    if (!closing) history.back();
    closing = true;
  }
  addEventListener('popstate', () => {
    closing = false;
    if (!dialog.open) return;
    dialog.close();
    photo.removeAttribute('src');
  });
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  // A tap beside the photo closes it, except for the second half of a double click that has just opened it.
  dialog.addEventListener('click', (e) => {
    if (e.target !== photo && !e.target.closest('button, a') && performance.now() - opened > 500) close();
  });
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  });
  let touch = null;
  stage.addEventListener('touchstart', (e) => {
    touch = e.touches.length === 1 && (window.visualViewport?.scale ?? 1) === 1 ? e.touches[0] : null;
  }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (!touch) return;
    const dx = e.changedTouches[0].clientX - touch.clientX;
    const dy = e.changedTouches[0].clientY - touch.clientY;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
    touch = null;
  });

  return {
    open(id) {
      opened = performance.now();
      show(id);
      dialog.showModal();
      history.pushState({ viewer: true }, ''); // so the phone's Back button closes the photo, not the page
    },
    update(album) {
      ({ photos, guests } = album);
      for (const el of extra) el.hidden = !album.admin;
      if (!dialog.open || closing) return;
      if (at() < 0) close(); // the photo has just been deleted
      else describe();
    },
  };
}
