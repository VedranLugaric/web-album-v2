// Small helpers shared by both pages.
import { splitNames } from './text.js?v=bfb23dcd';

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

// Opens a dialog that the back button closes, as if it were a page of its own.
export function openDialog(dialog) {
  dialog.showModal();
  history.pushState({ dialog: true }, '');
  dialog.addEventListener('close', () => { if (history.state?.dialog) history.back(); }, { once: true });
}
addEventListener('popstate', () => document.querySelector('dialog[open]')?.close());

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
