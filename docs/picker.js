// The list for choosing whose photos are shown, in the look of the page instead of the browser's own. Both pages use it.
import { make, script } from './dom.js?v=bfb23dcd';
import { signatures } from './text.js?v=bfb23dcd';

// root is an empty element; onchange runs when another name is chosen.
export function makePicker(root, onchange) {
  let value = ''; // the chosen name, empty for everyone
  let counts = new Map(); // name -> how many photos

  const name = script('');
  const count = make('span', { className: 'count' });
  const field = make('button', { type: 'button' }, make('span', { textContent: 'Foto by' }), ' ', name, ' ', count);
  const list = make('div', { className: 'people' });
  list.setAttribute('role', 'radiogroup');
  list.setAttribute('aria-label', 'Slike gosta');
  root.append(field, list);

  let watcher; // the back button of the phone closes the list too, in browsers that have a CloseWatcher
  function open(yes) {
    root.classList.toggle('open', yes);
    list.hidden = !yes;
    field.setAttribute('aria-expanded', yes);
    watcher?.destroy();
    watcher = yes && window.CloseWatcher ? new CloseWatcher() : null;
    watcher?.addEventListener('close', close);
  }
  function close() {
    open(false);
    field.focus({ preventScroll: true });
  }
  function sign() {
    name.textContent = value || 'Svi gosti';
    count.textContent = counts.get(value) ?? '';
  }
  function reset() {
    value = '';
    open(false);
    sign();
  }
  reset();

  const row = ([called, photos]) => make('label', {},
    make('input', { type: 'radio', name: 'by', value: called }),
    make('span', { textContent: called || 'Svi gosti' }), ' ', make('span', { className: 'count', textContent: photos }));

  field.onclick = () => {
    open(list.hidden);
    if (list.hidden) return;
    const chosen = [...list.querySelectorAll('input')].find((input) => input.value === value);
    chosen.checked = true;
    chosen.focus();
    list.scrollIntoView({ block: 'nearest' });
  };
  list.addEventListener('change', (e) => {
    value = e.target.value;
    sign();
    onchange();
  });
  list.addEventListener('click', (e) => { if (e.detail) close(); }); // a tap closes it, the arrow keys do not
  root.addEventListener('click', (e) => { if (e.target === root) close(); }); // beside the list
  root.addEventListener('keydown', (e) => {
    if (list.hidden || !['Enter', 'Escape'].includes(e.key)) return;
    e.preventDefault();
    close();
  });
  root.addEventListener('focusout', (e) => { if (e.relatedTarget && !root.contains(e.relatedTarget)) open(false); });

  return {
    get value() { return value; },
    reset,
    fill(album) {
      const names = signatures(album);
      if (value && !names.has(value)) reset(); // renamed or deleted in the meantime
      if (!list.hidden) return; // it must not change under someone's finger
      counts = new Map([['', album.photos.length], ...names]);
      list.replaceChildren(...[...counts].map(row));
      sign();
    },
  };
}
