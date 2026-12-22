// Small helpers shared by both pages.
import { signatures, splitNames } from './text.js?v=5ecbbd54';

// Inside someone else's page the organizer could be tricked into clicking, so the page stays blank there.
// GitHub Pages cannot send the header that forbids framing.
if (window.top !== window.self) {
  document.documentElement.hidden = true;
  throw new Error('Stranica se ne otvara unutar drugih stranica.');
}

export const $ = (id) => document.getElementById(id);

export function make(tag, props, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}
export const button = (textContent, onclick) => make('button', { type: 'button', textContent, onclick });
export const script = (textContent) => make('em', { textContent });

// "Ana i Marko" with the handwritten connector
export function couple(name) {
  const [first, link, second] = splitNames(name);
  return second ? [first, ' ', script(link), ` ${second}`] : [first];
}

// A button with a photo that fades in once it has loaded.
export function tile(src, onclick) {
  const img = make('img', { loading: 'lazy', decoding: 'async', onload: () => img.classList.add('loaded') });
  img.src = src;
  return make('button', { type: 'button', className: 'tile', onclick }, img);
}

// The list for choosing whose photos are shown. While it may be open it stays as it is,
// because a phone answers with a position in it.
export function fillGuests(select, album) {
  const names = signatures(album);
  const { value } = select;
  if (select.length && document.activeElement === select && (!value || names.has(value))) return;
  select.replaceChildren(new Option(`Svi gosti (${album.photos.length})`, ''),
    ...[...names].map(([name, count]) => new Option(`${name} (${count})`, name)));
  select.value = names.has(value) ? value : '';
}
